# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and [`typescript-eslint`](https://typescript-eslint.io) in your project.

## Board (laptop)

`#board` is a planning screen for a laptop. Left: a menu of Apple Reminders
(default list, dated, filtered by day) and Course+ projects. Middle: open space.
Drag tasks in, drop one on another to stack them into a group, click a stack to
go inside. Right: the day's calendar. Drop a task or a stack on it to block
time, drag a block to move it, pull an edge to stretch it. Works for today and
tomorrow.

- Code: `src/surfaces/Board.jsx`, `src/lib/boardModel.js` (pure rules, tested in
  `tests/boardModel.test.js`), `src/lib/useBoardData.js`, `src/board.css`.
- Tasks and blocks are the same rows the phone app uses. Ticks and due-date
  changes go through `today_reminder_actions`, so they reach Apple Reminders on
  the Mac agent's next run.
- Only the open-space layout (positions, groups, group names, kind of work,
  start text) is new state. It lives in `localStorage` (`today.board.v1`) on the
  laptop and is never written into a reminder or a Course+ task.
- As a Mac app: open the live site in Chrome (Install) or Safari (File, Add to
  Dock). An installed window that is wide and mouse-driven opens on the Board
  (`src/Root.jsx`).
- Keyboard: arrows move a cursor between cards (and between rows inside an
  open group), Enter opens a group or a task's prompt, C / D / P mark Claude
  work / Deep work / Physical (again to clear), X ticks, Esc backs out.
- Launching: the prompt view can start a Claude Code session (`claude --bg`)
  in a folder Claude guesses and you confirm. That needs the launcher on the
  Mac, installed once with `sh tools/board-launcher/install.sh` (listens on
  127.0.0.1:8796 only and accepts only the Board's own origin). Without it the
  prompt can still be copied. `BOARD_LAUNCHER_DRY=1` makes it log instead of
  launch, for testing.
- To look at it without a login or real data: `npm run dev`, then open
  `/board-preview.html`. It runs the real Board against in-memory tables
  (`src/boardPreviewFetch.js`); `window.__boardWrites` lists every write.
