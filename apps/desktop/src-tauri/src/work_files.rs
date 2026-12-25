//! Where the sidecar keeps the files it makes (separated stems, classified
//! clips, generated music), and keeping that folder tidy.
//!
//! They live in the app's data folder, next to the project database. They
//! used to land in the sidecar's own folder, which in a packaged build is
//! inside Dawsons.app: updating the app deleted every separated stem, and a
//! read-only location (running from the DMG) couldn't analyse at all.

use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, SystemTime};

use rusqlite::Connection;
use serde_json::Value;
use uuid::Uuid;

/// Read by services/ai-sidecar/app/config.py.
pub const WORK_DIR_ENV: &str = "DAWSONS_WORK_DIR";
/// Name of the folder earlier versions used, wherever the sidecar ran from.
const OLD_WORK_DIR: &str = ".dawsons-work";
/// One folder per job inside each of these (app/storage/paths.py).
const KINDS: [&str; 3] = ["analysis", "classify", "generate"];
/// Unused files are kept this long, in case the project isn't saved yet.
const KEEP_UNUSED: Duration = Duration::from_secs(14 * 24 * 60 * 60);

pub fn work_dir(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("work")
}

/// Run once at startup, before the sidecar: bring stems of saved projects
/// over from the old folder, then remove files no project uses. Any database
/// error means nothing is deleted on this launch.
pub fn tidy(conn: &Connection, work_dir: &Path) {
    match adopt_old_files(conn, work_dir).and_then(|()| remove_unused(conn, work_dir)) {
        Ok(0) => {}
        Ok(n) => tracing::info!("removed {n} unused work folder(s)"),
        Err(e) => tracing::warn!("work files left as they are: {e}"),
    }
}

/// Splits an old-style path into (job folder, where that job belongs now,
/// the file inside it): `<anything>/.dawsons-work/<kind>/<job id>/<file>`.
fn split_old_path(path: &str, work_dir: &Path) -> Option<(PathBuf, PathBuf, PathBuf)> {
    let path = Path::new(path);
    let parts: Vec<Component> = path.components().collect();
    let at = parts.iter().rposition(|c| c.as_os_str() == OLD_WORK_DIR)?;
    let kind = parts.get(at + 1)?.as_os_str().to_str()?;
    let job = parts.get(at + 2)?.as_os_str().to_str()?;
    let rest = &parts[at + 3..];
    let plain = rest.iter().all(|c| matches!(c, Component::Normal(_)));
    if !KINDS.contains(&kind) || Uuid::parse_str(job).is_err() || rest.is_empty() || !plain {
        return None;
    }
    let old_job: PathBuf = parts[..at + 3].iter().collect();
    Some((
        old_job,
        work_dir.join(kind).join(job),
        rest.iter().collect(),
    ))
}

/// The new path for an old one, moving its job folder if needed. None when
/// it isn't an old path or the file is gone (the saved path then stays).
fn adopt(path: &str, work_dir: &Path) -> Option<String> {
    let (old_job, new_job, file) = split_old_path(path, work_dir)?;
    if !new_job.exists() && old_job.is_dir() {
        if let Err(e) = move_dir(&old_job, &new_job) {
            tracing::warn!("could not move {old_job:?}: {e}");
        }
    }
    let new_path = new_job.join(file);
    if !new_path.is_file() {
        return None;
    }
    new_path.to_str().map(str::to_string)
}

/// Rename, or copy when that isn't possible (another disk, read-only app).
/// A copy only appears under its real name once complete, and the original
/// is left alone.
fn move_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent)?;
    }
    if fs::rename(from, to).is_ok() {
        return Ok(());
    }
    let partial = to.with_extension("partial");
    let _ = fs::remove_dir_all(&partial);
    copy_dir(from, &partial)
        .and_then(|()| fs::rename(&partial, to))
        .inspect_err(|_| {
            let _ = fs::remove_dir_all(&partial);
        })
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        let kind = entry.file_type()?;
        if kind.is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else if kind.is_file() {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

/// Applies `change` to every string in a JSON value; true if any changed.
fn update_strings(value: &mut Value, change: &dyn Fn(&str) -> Option<String>) -> bool {
    match value {
        Value::String(s) => match change(s) {
            Some(new) => {
                *s = new;
                true
            }
            None => false,
        },
        Value::Array(items) => items
            .iter_mut()
            .fold(false, |hit, v| update_strings(v, change) | hit),
        Value::Object(map) => map
            .iter_mut()
            .fold(false, |hit, (_, v)| update_strings(v, change) | hit),
        _ => false,
    }
}

fn adopt_old_files(conn: &Connection, work_dir: &Path) -> Result<(), String> {
    for (project_id, data) in rows(conn, "SELECT project_id, data FROM scene_graphs")? {
        if !data.contains(OLD_WORK_DIR) {
            continue;
        }
        let Ok(mut graph) = serde_json::from_str::<Value>(&data) else {
            continue;
        };
        if update_strings(&mut graph, &|s| adopt(s, work_dir)) {
            conn.execute(
                "UPDATE scene_graphs SET data = ?2 WHERE project_id = ?1",
                rusqlite::params![project_id, graph.to_string()],
            )
            .map_err(|e| format!("failed to update moved paths: {e}"))?;
        }
    }
    Ok(())
}

fn rows(conn: &Connection, sql: &str) -> Result<Vec<(String, String)>, String> {
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let found = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(|e| e.to_string())?;
    found
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

/// Deletes job folders that nothing in the database mentions and that
/// haven't been touched for a while. Only folders named with a job id,
/// directly inside our own three folders, are ever considered.
fn remove_unused(conn: &Connection, work_dir: &Path) -> Result<usize, String> {
    let mut used = String::new();
    for sql in [
        "SELECT project_id, data FROM scene_graphs",
        "SELECT id, COALESCE(source_file, '') FROM projects",
        "SELECT id, file_path FROM voice_notes",
    ] {
        for (_, text) in rows(conn, sql)? {
            used.push_str(&text);
            used.push('\n');
        }
    }

    let mut removed = 0;
    for kind in KINDS {
        let Ok(entries) = fs::read_dir(work_dir.join(kind)) else {
            continue; // nothing of this kind was ever made
        };
        for entry in entries.flatten() {
            let name = entry.file_name();
            let Some(job) = name.to_str().filter(|n| Uuid::parse_str(n).is_ok()) else {
                continue;
            };
            let is_dir = entry.file_type().is_ok_and(|t| t.is_dir());
            if !is_dir || used.contains(job) || !is_old(&entry.path()) {
                continue;
            }
            match fs::remove_dir_all(entry.path()) {
                Ok(()) => removed += 1,
                Err(e) => tracing::warn!("could not remove {:?}: {e}", entry.path()),
            }
        }
    }
    Ok(removed)
}

fn is_old(path: &Path) -> bool {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| SystemTime::now().duration_since(t).ok())
        .is_some_and(|age| age > KEEP_UNUSED)
}

#[cfg(test)]
mod tests {
    use super::*;

    const JOB: &str = "7d3a1c52-0c0e-4f0a-9a55-0d4f0c1f2b3a";
    const OTHER: &str = "11111111-2222-4333-8444-555555555555";

    fn setup() -> (PathBuf, Connection) {
        let root = std::env::temp_dir().join(format!("dawsons-work-test-{}", Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE projects (id TEXT, source_file TEXT);
             CREATE TABLE scene_graphs (project_id TEXT, data TEXT);
             CREATE TABLE voice_notes (id TEXT, file_path TEXT);",
        )
        .unwrap();
        (root, conn)
    }

    fn write(path: &Path) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, b"audio").unwrap();
    }

    fn save(conn: &Connection, path: &Path) {
        let graph =
            serde_json::json!({"song": {"tracks": [{"name": "vocals", "audioFilePath": path}]}});
        conn.execute(
            "INSERT INTO scene_graphs VALUES ('p', ?1)",
            [graph.to_string()],
        )
        .unwrap();
    }

    fn saved_path(conn: &Connection) -> PathBuf {
        let (_, data) = rows(conn, "SELECT project_id, data FROM scene_graphs")
            .unwrap()
            .remove(0);
        let graph: Value = serde_json::from_str(&data).unwrap();
        PathBuf::from(
            graph["song"]["tracks"][0]["audioFilePath"]
                .as_str()
                .unwrap(),
        )
    }

    fn make_old(dir: &Path) {
        let then = SystemTime::now() - KEEP_UNUSED - Duration::from_secs(60);
        fs::File::open(dir).unwrap().set_modified(then).unwrap();
    }

    #[test]
    fn stems_inside_the_app_are_brought_over_and_the_project_follows() {
        let (root, conn) = setup();
        let old = root.join("Dawsons.app/Contents/Resources/dawsons-sidecar/.dawsons-work");
        let stem = old.join("analysis").join(JOB).join("stems/vocals.wav");
        write(&stem);
        save(&conn, &stem);
        let work = root.join("data/work");

        tidy(&conn, &work);
        let expected = work.join("analysis").join(JOB).join("stems/vocals.wav");
        assert_eq!(saved_path(&conn), expected);
        assert!(expected.is_file());
        tidy(&conn, &work); // a second launch changes nothing
        assert_eq!(saved_path(&conn), expected);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_missing_old_file_keeps_its_saved_path() {
        let (root, conn) = setup();
        let gone = root.join(".dawsons-work/analysis").join(JOB).join("a.wav");
        save(&conn, &gone);
        tidy(&conn, &root.join("work"));
        assert_eq!(saved_path(&conn), gone);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn paths_that_are_not_ours_are_ignored() {
        let work = Path::new("/w");
        for p in [
            "/Users/a/Music/song.wav".to_string(),
            format!("/x/.dawsons-work/other/{JOB}/a.wav"),
            "/x/.dawsons-work/analysis/not-an-id/a.wav".to_string(),
            format!("/x/.dawsons-work/analysis/{JOB}/../../a.wav"),
            format!("/x/.dawsons-work/analysis/{JOB}"),
        ] {
            assert!(split_old_path(&p, work).is_none(), "{p}");
        }
    }

    #[test]
    fn only_old_unused_job_folders_are_removed() {
        let (root, conn) = setup();
        let work = root.join("work");
        let used = work.join("analysis").join(JOB);
        let unused = work.join("generate").join(OTHER);
        let recent = work.join("classify").join(OTHER);
        let not_a_job = work.join("analysis/my folder");
        for dir in [&used, &unused, &recent, &not_a_job] {
            write(&dir.join("a.wav"));
        }
        for dir in [&used, &unused, &not_a_job] {
            make_old(dir);
        }
        save(&conn, &used.join("a.wav"));

        tidy(&conn, &work);
        assert!(used.exists() && recent.exists() && not_a_job.exists());
        assert!(!unused.exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn nothing_is_removed_when_the_database_cannot_be_read() {
        let (root, conn) = setup();
        let work = root.join("work");
        let unused = work.join("generate").join(OTHER);
        write(&unused.join("a.wav"));
        make_old(&unused);
        conn.execute_batch("DROP TABLE voice_notes").unwrap();
        tidy(&conn, &work);
        assert!(unused.exists());
        fs::remove_dir_all(root).unwrap();
    }
}
