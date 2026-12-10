# Restoring the LeadOrbit CRM on a new server

Use this if the VPS (80.241.220.128) dies. The code is in this GitHub repo. The data and the secret settings are in Google Drive, in the `CRM-Backups/<date>/` folders. A new backup is made every day at about 8 pm IST, and the last 7 days are kept.

Each backup folder holds:

| File | What it is |
|---|---|
| `crm_database.gz` | Full MongoDB dump of `crm_database`: leads, chats, users, settings and everything else. |
| `uploads.tar.gz` | `backend/uploads` (WhatsApp media, PIs, call recordings, APKs), `backend/product_docs` and `backend/daily_videos`. |
| `server_config.tar.gz` | `backend/.env` (all API keys: WhatsApp, Cashfree, Gemini and others), `frontend/.env`, the nginx site, the autostart script, the crontab, the backup script and timer, and `pip-freeze.txt`. **This contains secrets, so keep it private.** |

## Steps (Ubuntu 22.04)

1. **Install the base software**: nginx, python3.10 with venv, Node 18 or newer, docker, rclone and certbot.
   ```
   apt update && apt install -y nginx python3-venv python3-pip docker.io rclone certbot python3-certbot-nginx ffmpeg
   ```
   ffmpeg is required for chat voice notes and video.
2. **Start MongoDB**:
   ```
   docker run -d --name mongo --restart unless-stopped -p 127.0.0.1:27017:27017 -v /data/mongo:/data/db mongo:7
   ```
   The old server reached Mongo at `172.18.0.2:27017`. Put the new address in `MONGO_URL` in `backend/.env`.
3. **Get the latest backup**. Run `rclone config` once (Google Drive remote, named `gdrive`), then:
   ```
   rclone lsd gdrive:CRM-Backups
   rclone copy gdrive:CRM-Backups/<latest-date> /root/restore
   ```
4. **Restore the database**:
   ```
   docker exec -i mongo mongorestore --archive --gzip --drop < /root/restore/crm_database.gz
   ```
5. **Get the code and restore the files and settings**:
   ```
   git clone https://github.com/<owner>/CitSpray-WA-CRM /var/www/crm
   cd /var/www/crm
   tar xzf /root/restore/uploads.tar.gz -C backend
   tar xzf /root/restore/server_config.tar.gz -C /root/restore/cfg
   cp /root/restore/cfg/backend.env backend/.env
   cp /root/restore/cfg/frontend.env frontend/.env
   ```
   Fix `MONGO_URL` in `backend/.env` if Mongo's address changed.
6. **Set up the backend**:
   ```
   cd backend && python3 -m venv venv && venv/bin/pip install -r requirements.txt
   ```
   If anything is missing, use `cfg/pip-freeze.txt`, which has the exact package versions. Then start it:
   ```
   setsid nohup venv/bin/gunicorn -k uvicorn.workers.UvicornWorker -w 4 -b 127.0.0.1:5001 server:app >> backend.log 2>&1 &
   ```
   Copy `cfg/crm_autostart.sh` to `/root` and add `@reboot /root/crm_autostart.sh` to the crontab so it starts at boot.
7. **Build the frontend**:
   ```
   cd ../frontend && npm install --legacy-peer-deps && npm run build
   ```
8. **Set up nginx and HTTPS**:
   ```
   cp /root/restore/cfg/nginx-crm /etc/nginx/sites-enabled/crm
   certbot --nginx -d crm.mangalamagro.in
   systemctl reload nginx
   ```
9. **Point DNS**: set the A record for `crm.mangalamagro.in` to the new server's IP.
10. **Update outside services**:
    - In Meta (WhatsApp), the webhook URL stays the same if the domain stays the same.
    - Re-whitelist the IP or domain in Cashfree if it changed.
    - The Android app needs no change, because it uses the domain.
11. **Check it works**: log in, open a chat, send a message, and open a PI and an image.
12. **Restart daily backups**:
    ```
    cp cfg/backup_crm_daily.sh /root/
    cp cfg/crm-backup.* /etc/systemd/system/
    systemctl enable --now crm-backup.timer
    ```

The OMS is a separate app with its own backup (`gdrive:oms-backups`, encrypted). See `/root/RESTORE.md` on the server, which is also kept in `server_config.tar.gz`.
