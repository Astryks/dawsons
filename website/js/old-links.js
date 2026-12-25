// Old share links and Discover's "open this song" go to the classic DAW.
if (/[?&](song|state)=/.test(location.search)) location.replace("classic.html" + location.search);
