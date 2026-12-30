# 👑 VIP MAMUN Bot

WhatsApp group bot by **VIP MAMUN** — dot (`.`) prefix, fancy boxed menu, 135+ commands.

- 🌐 **.public** — everyone can use menu/commands
- 🔒 **.private** — only owner can use commands (owner commands are always owner-only)
- 👥 Group: `.kick .add .promote .demote .tagall .hidetag .warn .close .open .invite .revoke .groupinfo`
- 🛡️ Protection: `.antilink on/off` (link = delete + kick), `.antispam on/off`
- 👋 Auto welcome/goodbye: `.welcome on/off`, `.setwelcome text @user {group}`, `.goodbye on/off`, `.setgoodbye text`
- 🎮 Games/fun: `.dice .coin .slots .tictactoe .snake .guess .rps .ludo .truth .dare .ship .8ball .joke .quote .fact`
- 🛡️ More protection: `.antisticker .antivoice .antimedia on/off` (delete + warn, 3 warns = kick), `.antidelete on/off`
- 📊 Group extras: `.poll Question | A | B`, `.groupstats`, `.everyone`, `.approve/.reject/.requests` (join requests)
- 🎵 Downloader: `.song <name>` sends mp3, `.video <name>` sends mp4 (max 60 MB) — needs yt-dlp (below)
- 🖼️ Media: `.sticker` (reply image), `.toimage` (reply sticker), `.tomp3` (reply video/audio), `.vv` view-once, `.ssweb <url>` screenshot — needs ffmpeg
- 🛠️ Tools: `.calc .qr .font .password .shorturl .weather .translate .define .news`
- 🤗 30 reaction commands: `.hug .kiss .slap .pat ...`
- 👑 Owner: `.public .private .mode .broadcast .block .unblock .leave`

> Note: `.ig/.tiktok/.fb` etc. give search links. `.gpt/.copilot` need an AI API key. Only download content you have the right to use.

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

## 🎵 .song / .video setup (yt-dlp)

`.song <name>` searches YouTube and sends the audio as mp3. `.video <name>` sends mp4 (60 MB limit).
If yt-dlp is missing, the bot replies with these install steps plus a search link:

```bash
# Termux
pkg install python ffmpeg -y
pip install yt-dlp
```

ffmpeg is also needed for `.sticker`, `.toimage` and `.tomp3`.
