mod audio_engine;
mod commands;
mod scene_graph;
mod sidecar;
mod state;
mod work_files;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tracing_subscriber::fmt::init();

    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(state::AppState::default())
        .setup(|app| {
            let state = app.state::<state::AppState>();
            state.init_audio();
            state.init_db(app.handle());
            state.tidy_work_files(app.handle()); // before the sidecar can write there
            state.init_sidecar(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::greet,
            commands::transport::debug_play_test_tone,
            commands::transport::debug_play_reversed_pitched_tone,
            commands::transport::apply_effects_to_file,
            commands::transport::move_track,
            commands::transport::remove_track,
            commands::transport::transport_status,
            commands::transport::transport_play,
            commands::transport::transport_pause,
            commands::transport::transport_stop,
            commands::transport::transport_seek,
            commands::transport::set_track_offset,
            commands::transport::list_tracks,
            commands::transport::set_track_muted,
            commands::transport::soundfont_available,
            commands::transport::play_instrument_note,
            commands::transport::play_instrument_chord,
            commands::sidecar::sidecar_status,
            commands::analysis::start_analysis,
            commands::analysis::analysis_status,
            commands::analysis::load_stems_from_result,
            commands::project::save_scene_graph,
            commands::project::get_scene_graph,
            commands::demo_songs::list_demo_songs,
            commands::demo_songs::load_demo_song,
            commands::project::list_projects,
            commands::project::create_project,
            commands::project::rename_project,
            commands::project::delete_project,
            commands::export::export_mix,
            commands::export::export_stems,
            commands::voice_notes::start_voice_recording,
            commands::voice_notes::stop_voice_recording,
            commands::voice_notes::list_voice_notes,
            commands::voice_notes::delete_voice_note,
            commands::voice_notes::play_voice_note,
            commands::voice_notes::play_voice_note_as_instrument,
            commands::voice_notes::play_voice_note_as_chord,
            commands::smart_upload::start_clip_classification,
            commands::smart_upload::clip_classification_status,
            commands::smart_upload::load_clip_into_layer,
            commands::generate::start_music_generation,
            commands::generate::music_generation_status,
            commands::generate::load_generated_clip,
            commands::pitch_crepe::start_high_accuracy_pitch_detection,
            commands::pitch_crepe::high_accuracy_pitch_detection_status,
            commands::pitch_crepe::play_crepe_notes_as_instrument,
        ])
        .run(tauri::generate_context!())
        .expect("error while running dawsons");
}
