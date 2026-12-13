# Relay • direct transfer

Extract this archive into a clean GitHub repository. For an existing deployment replace the old files, including the public folder, and remove any obsolete database settings. Use Render → New → Blueprint and connect the repository. Set RELAY_PASSWORD to a unique random password of at least 12 characters. Share it separately from the link.

For a manual Python web service use one instance, build with `pip install -r requirements.txt`, health check /health and start with:

    uvicorn relay:app --host 0.0.0.0 --port $PORT --workers 1 --no-access-log --ws-max-size 65536

Open the HTTPS URL in two browsers. Sign in on both. Connect displays the URL as a QR code. Keep both tabs awake until transfer completes. Up to eight tabs can join. Every participant can read and change the shared text and download offered files. The limits are 12,000 UTF-16 units of text and 100 MiB per file. Leave clears this app's active session and local offers. Other tabs retain their current text until cleared or closed. If disconnected, rejoin with the password. Changes in a disconnected tab can be lost.

The app uses WebRTC data channels for text, file listings and file bytes. No server content store, browser database, local storage, session storage or login cookie is used. Render hosts the application, checks the password over WSS and exchanges WebRTC session descriptions. It holds live sockets and temporary authentication rate limits in memory. The configured password persists in Render settings. Connection metadata may be logged by infrastructure. Peers can learn network addresses. Google STUN helps find network routes. No TURN relay or upload fallback is configured, so restrictive networks may prevent connections. Try another network if direct pairing fails.

Use only with trusted participants and a trusted host. Browser memory, system swap, clipboard history, password managers, downloads and copies made by recipients are outside the app's control. Closing a tab cannot remotely erase copies. This build does not erase any data from earlier deployments.
