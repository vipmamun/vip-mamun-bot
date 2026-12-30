# 👑 VIP MAMUN Bot

WhatsApp group bot by **VIP MAMUN** — dot (`.`) prefix, fancy boxed menu, 109+ commands.

- 🌐 **.public** — everyone can use menu/commands
- 🔒 **.private** — only owner can use commands (owner commands are always owner-only)
- 👥 Group: `.kick .add .promote .demote .tagall .hidetag .warn .close .open .invite .revoke .groupinfo`
- 🛡️ Protection: `.antilink on/off` (link = delete + kick), `.antispam on/off`
- 👋 Auto welcome/goodbye: `.welcome on/off`, `.setwelcome text @user {group}`, `.goodbye on/off`, `.setgoodbye text`
- 🎮 Games/fun: `.dice .coin .slots .tictactoe .truth .dare .ship .8ball`
- 🛠️ Tools: `.calc .qr .font .password .shorturl .weather`
- 🤗 30 reaction commands: `.hug .kiss .slap .pat ...`
- 👑 Owner: `.public .private .mode .broadcast .block .unblock .leave`

> Note: `.song/.video/.ig` etc. give search links (direct downloading needs a downloader API key). `.gpt/.copilot` need an AI API key. `.sticker` needs ffmpeg.

## ▶️ Demo (no login needed)

```bash
node demo.js
```

Simulates a group chat in the terminal: menu, kick, welcome, goodbye, anti-link, games, private/public mode.

## 📱 Run on Termux (real WhatsApp)

```bash
pkg update && pkg install nodejs git -y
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
