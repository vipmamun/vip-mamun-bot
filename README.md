# 👑 VIP MAMUN Bot

WhatsApp group bot by **VIP MAMUN** — dot (`.`) prefix, premium boxed menu, **349 commands** (512 with aliases, v2.2.2).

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
- 🤗 53 reaction GIF commands: `.hug .kiss .slap .pat .bleh .yeet ...`
- 👑 Owner: `.public .private .mode .broadcast .block .unblock .leave`

> Note: only download content you have the right to use.

## 🔧 v2.2.2 (A-to-Z fix: .vv + .song/.video)
- `.vv`: deep view-once detection (any wrapper), cache-first on arrival, download variants (original/inner/reupload) with timeouts, recent-message store retry at .vv time, detailed `[vv]` logs, flood-guard/history-sync caching
- `.song/.video`: if top search result is DRM/403/bot-blocked, automatically tries next search results (up to 8) with progress note; clearer Bengali errors

## 👁️ v2.2.1 (.vv view-once fix)
- `.vv` reply to view-once OR bare `.vv` = latest view-once in chat; `.vv2/.😀/.😂` aliases
- Auto-save cache now unwraps every wrapper (incl. deviceSentMessage = owner's own phone), waits for in-flight download, caches history-sync view-once, anti protections never block our commands/view-once, Bengali premium errors

## ✨ v2.2.0 (Krishna-style pack, VIP MAMUN branding)
- 🎵 `.song/.play/.ytmp3`, 🎬 `.video/.mp4/.ytmp4/.video2` — instant progress reply, separate queues, deadlines, Bengali errors, 55MB cap
- 🎨 `.img <text>` AI image (any language) + `.gimg <keyword>` image search; `.groq/.gemini` AI
- 🌸 Anime: `.waifu .neko .itachi .naruto .nezuko .miku .itori .astatus .couplepp`
- 🛡️ Anti suite: `.antiall .antibot .antiemoji .antifake .antimention .antiword .panic .protection .rules/.setrules .setwarn .autoadmin` — modes `on/off/delete/warn/kick`
- 📥 Downloader: `.fb .insta .tiktok .twitter <link>`, `.gitclone`, `.spotify/.spotifysearch`, `.sendaudio/.sendvideo`, `.apk` search
- ✨ Ephoto: 33 local text effects (`.ephoto` list, e.g. `.luxurygold VIP MAMUN`) — needs ffmpeg + fonts-dejavu-core (in Dockerfile)
- 🙏 Devotion: `.gitaquotes .gitaverse .gitachapter .krishnaquotes .ramayanaquotes .bibleverse .quranverse .quranchapter`
- 👥 Group: `.desc .subject .disappear .pinmsg/.unpin .vcf .rtag .totag .getgcpp/.setgcpp .inviteuser .announce .gstatus`
- 🔎 Search: `.google .wiki .npm .ytsearch .gifsearch .unsplash .wallpapers .bbc`
- 🧰 Tools: `.attp/.ttp .emojimix .readqr .rename .tinyurl/.vgd/.cleanuri .sspc/.ssphone/.sstablet .get .checknumber .url` (media→link)
- 👑 Owner: `.autoreact .autoread .autotyping .autostatus .antiedit .blocklist .listgc .whois .raw .save .broadcastmedia .smartbroadcast`
- 👁️ `.vv/.vv2/.😀/.😂` view-once. Premium boxed replies everywhere; animation video ONLY on `.menu`.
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
