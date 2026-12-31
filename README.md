# 👑 VIP MAMUN Bot

WhatsApp group bot by **VIP MAMUN** — dot (`.`) prefix, fancy boxed menu, 174+ commands (v2.1.0).

- 🌐 **.public** — everyone can use menu/commands
- 🔒 **.private** — only owner can use commands (owner commands are always owner-only)
- 👥 Group: `.kick .add .promote .demote .tagall .hidetag .warn .close .open .invite .revoke .groupinfo`
- 🛡️ Protection: `.antilink on/off` (link = delete + kick), `.antispam on/off`
- 👋 Auto welcome/goodbye: `.welcome on/off`, `.setwelcome text @user {group}`, `.goodbye on/off`, `.setgoodbye text`
- 🎮 Games/fun: `.dice .coin .slots .tictactoe .snake .guess .rps .ludo .truth .dare .ship .8ball .joke .quote .fact`
- 🛡️ More protection: `.antisticker .antivoice .antimedia on/off` (delete + warn, 3 warns = kick), `.antidelete on/off`
- 📊 Group extras: `.poll Question | A | B`, `.groupstats`, `.everyone`, `.approve/.reject/.requests` (join requests)
- 🎵 Downloader: `.song <name>` sends mp3, `.video <name>` sends mp4 (max 55 MB, auto quality/compress) — needs yt-dlp (below)
- 🖼️ Media: `.sticker` (reply image), `.toimage` (reply sticker), `.tomp3` (reply video/audio), `.vv` view-once, `.ssweb <url>` screenshot — needs ffmpeg
- 🛠️ Tools: `.calc .qr .font .password .shorturl .weather .translate .define .news`
- 🤗 30 reaction commands: `.hug .kiss .slap .pat ...`
- 👑 Owner: `.public .private .mode .broadcast .block .unblock .leave`

> Note: `.ig/.tiktok/.fb` etc. give search links. Only download content you have the right to use.
> 🤖 `.ai <question>` free AI (Pollinations + fallbacks, no key). `.checkbot` lists confirmed VIP MAMUN bots + suspected other bots in group. `.mamun` owner profile card. Typo dot commands get did-you-mean suggestions. `.antistatus` (default ON) deletes group status + kicks poster (bot must be admin). `.vv` auto-saves view-once on arrival.

## ▶️ Demo (no login needed)

```bash
node demo.js
```

Simulates a group chat in the terminal: menu, kick, welcome, goodbye, anti-link, games, private/public mode.

## 📱 Run on Termux (real WhatsApp)

```bash
pkg update && pkg install nodejs git python ffmpeg -y
pip install yt-dlp
# copy this folder to your phone, then:
cd vip-mamun-bot
npm install
OWNER_NUMBER=91XXXXXXXXXX node index.js 91XXXXXXXXXX
```

Replace `91XXXXXXXXXX` with your number (country code + number, digits only).
The terminal shows a **pairing code**. On WhatsApp go to:
**Settings → Linked devices → Link a device → Link with phone number instead** and enter the code.

Keep Termux open while the bot runs. Session is saved in the `session/` folder, so next time just run `node index.js`.

⚠️ Use a spare number if possible — unofficial bots can get a number banned by WhatsApp.

## ☁️ Free hosting on Render (24/7, no Termux needed)

1. Push this repo to GitHub.
2. Go to [render.com](https://render.com) → sign up (free) → **New → Blueprint** → connect the repo. Render reads `render.yaml` automatically (free web service, build `npm install`, start `node index.js`).
   - Or manually: **New → Web Service** → connect repo → Runtime **Node**, Build `npm install`, Start `node index.js`, Instance type **Free**.
3. In the service's **Environment** tab, set:
   - `PHONE_NUMBER` = `91XXXXXXXXXX` (bot number, country code + number, digits only)
   - `OWNER_NUMBER` = `91XXXXXXXXXX` (your number)
4. Deploy, then open **Logs** — a **pairing code** will appear. On WhatsApp: **Settings → Linked devices → Link a device → Link with phone number instead** → enter the code.
5. Your bot URL will look like `https://vip-mamun-bot.onrender.com` — opening it shows `VIP MAMUN Bot alive`.

> ⚠️ **Free tier sleeps after ~15 minutes** with no web traffic, and the bot stops while asleep. Also the free filesystem is temporary: on restart/redeploy the `session/` folder is wiped, so you may need to pair again.

### Keep it awake with UptimeRobot (free)

1. Go to [uptimerobot.com](https://uptimerobot.com) → sign up (free).
2. **Add New Monitor** → Monitor Type **HTTP(s)** → URL = your Render URL (`https://vip-mamun-bot.onrender.com`) → Monitoring Interval **5 minutes**.
3. Save. UptimeRobot pings the keep-alive server every 5 minutes, so Render stays awake and the bot keeps running.

> Note: `.song/.video/.sticker` need `yt-dlp` + `ffmpeg`. The plain Node runtime on Render doesn't include them — those commands will reply with install steps. To get them, deploy with the included **Dockerfile** (Render → Runtime **Docker**) instead.

## 🎵 .song / .video setup (yt-dlp)

`.song <name>` searches YouTube and sends the audio as mp3. `.video <name>` sends mp4 (60 MB limit).
If yt-dlp is missing, the bot replies with these install steps plus a search link:

```bash
# Termux
pkg install python ffmpeg -y
pip install yt-dlp
```

ffmpeg is also needed for `.sticker`, `.toimage` and `.tomp3`.

## v2.0.0 — GOD LEVEL upgrade (2026-12-31)
- 172+ commands. Telegram pair-only bot: force-join @vipmamunbug + Instagram first, then Pair only (premium progress animation, no video).
- AI: `.ai/.gpt/.copilot/.ask` chat (free Pollinations, any language), `.image <text any language>`, `.summarize/.grammar/.caption/.bio/.hashtag/.wallpaper`
- `.anticall on/off` auto-reject calls, `.hack` prank, premium `.menu` + `.owner`, `.video <name>` full video, real `.lyrics/.news`
- New: `.tts .remind .note .todo .expense .currency .gold .cricket .forecast .github .anime .antibadword .level .leaderboard .daily .quiz .math .convert .bmi .age .qrcode .time .ip`
- Speed for 50+ users: group-metadata cache, debounced async store, heavy-job queue (song/video/image), session cap 60, flood guards.
- `.vv` improved: cached original message + media re-upload retry.
