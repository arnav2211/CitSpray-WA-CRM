#!/bin/bash
# CRM daily backup: Mongo dump + uploads + server config -> Google Drive via rclone.
# Keeps the last 7 days on Drive (CRM-Backups/<date>) and 2 days locally.
# Upload retries: Google often rate-limits rclone's shared client ("Quota exceeded ...
# Requests per minute"), so we retry slowly for up to ~2 hours instead of giving up.
# Restore steps: RESTORE_CRM.md in the CRM repo.
set -u
LOG=/root/backups/backup.log
DATE=$(TZ=Asia/Kolkata date +%F)
DIR=/root/backups/daily/$DATE
REMOTE=gdrive:CRM-Backups
KEEP_REMOTE=7
STATUS=/root/backups/last_status

log() { echo "[$(date '+%F %T')] $*" >> "$LOG"; }

mkdir -p "$DIR"
log "=== backup started for $DATE ==="

# 1. Mongo dump (via the mongo docker container)
if docker exec mongo mongodump --db crm_database --archive --gzip > "$DIR/crm_database.gz" 2>>"$LOG.dump"; then
  log "mongodump ok ($(du -h "$DIR/crm_database.gz" | cut -f1))"
else
  log "ERROR: mongodump failed"; echo "FAILED mongodump $DATE" > "$STATUS"; exit 1
fi

# 2. Uploads (WA media, PIs, call recordings, APKs, product docs, daily videos)
tar czf "$DIR/uploads.tar.gz" -C /var/www/crm/backend uploads product_docs daily_videos 2>>"$LOG" && \
  log "uploads ok ($(du -h "$DIR/uploads.tar.gz" | cut -f1))" || log "WARN: uploads tar failed"

# 3. Server config + secrets needed to rebuild the CRM elsewhere
CFG=$(mktemp -d)
cp /var/www/crm/backend/.env "$CFG/backend.env" 2>/dev/null
cp /var/www/crm/frontend/.env "$CFG/frontend.env" 2>/dev/null
cp /etc/nginx/sites-enabled/crm "$CFG/nginx-crm" 2>/dev/null
cp /root/crm_autostart.sh /root/backup_crm_daily.sh /etc/systemd/system/crm-backup.service /etc/systemd/system/crm-backup.timer "$CFG/" 2>/dev/null
cp /root/RESTORE.md "$CFG/OMS-RESTORE.md" 2>/dev/null
crontab -l > "$CFG/crontab.txt" 2>/dev/null
/var/www/crm/backend/venv/bin/pip freeze > "$CFG/pip-freeze.txt" 2>/dev/null
(cd /var/www/crm && git log -1 --format='%H %ci %s' > "$CFG/git-head.txt" && git status --porcelain --untracked-files=no > "$CFG/git-uncommitted.txt" && git diff > "$CFG/git-uncommitted.diff")
docker exec mongo mongod --version 2>/dev/null | head -1 > "$CFG/mongo-version.txt"
tar czf "$DIR/server_config.tar.gz" -C "$CFG" . && log "server config ok"
rm -rf "$CFG"

# 4. Push to Google Drive, retrying through rate limits
ok=0
for attempt in 1 2 3 4 5 6 7 8; do
  if rclone copy "$DIR" "$REMOTE/$DATE" --transfers 1 --checkers 2 --tpslimit 2 --retries 3 --low-level-retries 20 >>"$LOG" 2>&1; then
    ok=1; break
  fi
  log "upload attempt $attempt failed - waiting 15 min"
  sleep 900
done

if [ "$ok" = 1 ]; then
  log "uploaded to $REMOTE/$DATE"
  echo "OK $DATE $(date '+%F %T')" > "$STATUS"
  # 5. Keep the newest $KEEP_REMOTE dated folders on Drive
  rclone lsf "$REMOTE" --dirs-only --tpslimit 2 2>>"$LOG" | sed 's:/$::' | grep -E '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' | sort | head -n -$KEEP_REMOTE | while read -r d; do
    rclone purge "$REMOTE/$d" --tpslimit 2 >>"$LOG" 2>&1 && log "purged old remote backup $d"
  done
else
  log "ERROR: upload failed after 8 attempts - local copy kept in $DIR"
  echo "FAILED upload $DATE $(date '+%F %T')" > "$STATUS"
fi

# 6. Local retention: keep 2 newest days
ls -1d /root/backups/daily/*/ 2>/dev/null | sort | head -n -2 | while read -r d; do
  rm -rf "$d" && log "removed old local backup $d"
done
log "=== backup finished ==="
