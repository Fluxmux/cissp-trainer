<img src="assets/icon.svg" width="64" height="64" alt="">

# CISSP Trainer

A practice app for the CISSP exam that you run yourself. It has 1,073 questions, works on phone and desktop, and needs no account.

<img src="docs/practice.png" width="49%" alt="A practice question after a wrong answer, with the reason why each option is wrong"> <img src="docs/today.png" width="49%" alt="Start page with days until the exam, questions to review and a score for each domain">

- **Practice** by domain and difficulty. After each answer you see why the wrong options are wrong.
- **Review**: missed and guessed questions come back at once, then after 1, 3, 7 and 14 days.
- **Exam**: adaptive, 100 to 150 questions, 3 hours, no going back, with the stopping rules that ISC2 publishes.
- **Ready for the new outline**: the exam changes on 15 April 2027. Set your exam date and the app uses the right domain weights.
- **One progress for all your devices**, stored in a single file on your own computer.

These are not real exam questions, and the exam result is only an estimate. This project is not affiliated with ISC2. CISSP is a registered mark of ISC2, Inc.

## Install

### With Docker

You need [Docker](https://docs.docker.com/get-started/get-docker/) and [Git](https://git-scm.com/downloads).

```bash
git clone https://github.com/Fluxmux/cissp-trainer.git
cd cissp-trainer
docker compose up -d
```

Open http://localhost:8790. The app starts again by itself when Docker starts.

### With Node.js

You need [Node.js 24 or newer](https://nodejs.org/en/download) and Git. There are no packages to install.

```bash
git clone https://github.com/Fluxmux/cissp-trainer.git
cd cissp-trainer
npm start
```

Open http://localhost:8790. The app runs until you press Ctrl+C.

## Use it on your other devices

By default, only the computer that runs the app can open it.

> [!WARNING]
> The app has no login. Everyone who can reach it can use it and change your progress. Open it only to a network that you trust, such as your home network or a VPN like Tailscale. Do not put it on the internet.

- **Docker:** copy `.env.example` to `.env`, set `CISSP_BIND=0.0.0.0`, and run `docker compose up -d` again.
- **Node.js:** use `npm run start:network` instead of `npm start`.

Then open `http://<address of that computer>:8790` on the other device. If that does not work, allow port 8790 in the firewall of the computer.

If you use a reverse proxy, let it pass on the original `Host` header. Otherwise the app refuses to save your answers.

## Settings

| Setting | Docker (`.env`) | Node.js (environment variable) | Default |
|---|---|---|---|
| Port | `CISSP_PORT` | `PORT` | `8790` |
| Who can connect | `CISSP_BIND` | `HOST` | This computer only |
| Time zone | `TZ` | `TZ` | Docker: UTC. Node.js: your system's |
| Folder for your progress | Volume `cissp-trainer_progress` | `DATA_DIR` | Node.js: `data/` in the project |

## Update

```bash
git pull
docker compose up -d --build    # with Node.js: stop the app and run npm start again
```

Your progress is kept.

## Back up your progress

Open **Sources** in the app and select **Download all your progress**. This gives you a readable JSON file, but the app cannot import it.

For a backup that you can restore, stop the app and copy the database. With Docker:

```bash
docker compose stop
docker compose cp app:/data ./backup
docker compose start
```

To put that backup back:

```bash
docker compose stop
docker compose run --rm -v ./backup:/backup app cp /backup/cissp.db /data/
docker compose start
```

With Node.js, copy the `data` folder.

To remove the app and all progress from Docker, run `docker compose down --volumes`.

## Start it automatically without Docker

On Linux with systemd, for a clone in `~/cissp-trainer`:

```bash
mkdir -p ~/.config/systemd/user
sed "s#/usr/bin/env node#$(command -v node)#" ~/cissp-trainer/deploy/cissp-trainer.service > ~/.config/systemd/user/cissp-trainer.service
systemctl --user enable --now cissp-trainer
loginctl enable-linger    # also run when you are not logged in
```

The service stores your progress in `~/.local/state/cissp-trainer`, not in `data/`.

## Change something

| File | What it does |
|---|---|
| `server.mjs` | Serves the app and a small API. No dependencies |
| `public/app.js` | The screens |
| `public/engine.js` | Review schedule, scores and the adaptive exam |
| `content/` | The questions |

```bash
npm run build    # after a change in content/: checks all questions and writes public/bank.json
npm test
```

Restart the app after a change, because the server reads its files at start.

ISC2 does not publish the difficulty of its questions or the exact pass point. The app assumes a pass point of 70% correct on medium questions.

## Questions and license

- 1,000 questions are by Rick Pack, from [cissp-practice-quiz](https://github.com/RickPack/cissp-practice-quiz), under [CC BY 4.0](content/rickpack/LICENSE). Only the format is changed. They are in `content/rickpack/` and in `public/bank.json`.
- 73 questions were written by AI (Claude) for this app: new topics in the 2027 outline, ordering and matching. No expert has reviewed them. They are in `content/extra-mc.mjs`.
- Everything except Rick Pack's questions is under the [MIT license](LICENSE).

Found a wrong answer? [Open an issue](https://github.com/Fluxmux/cissp-trainer/issues) with the text of the question.
