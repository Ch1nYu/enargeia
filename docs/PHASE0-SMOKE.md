# Phase 0：HyperFrames v0.10.x Windows 冒煙實測

實測日期：2026-12-08　｜　結論：**`hyperframes@0.10.23`（npm `latest`）在 Windows 上可用，已釘選為相依版本。** 沒有需要退回舊版的 HyperFrames 問題；唯一的阻斷是本機 `%USERPROFILE%\.cache` 的 ACL 讓 Chrome sandbox 起不來，跟 HyperFrames 版本無關（見 §3）。

## 1. 測試環境

| 項目 | 版本 |
| :--- | :--- |
| OS | Windows 11 Enterprise 10.0.26300（x64，i7-13700F，32 GB） |
| Node | v22.20.0（`hyperframes@0.10.x` 的 `engines` 要求 `>=22.19.0`） |
| HyperFrames | `0.10.23`（2026-12-08 的 npm `latest`；`0.10.x` 線上最新版） |
| Chrome | `chrome-headless-shell 158.0.8127.88`（`hyperframes browser ensure` 下載） |
| ffmpeg / ffprobe | 8.1.1-essentials_build-www.gyan.dev |
| Python | 3.15.1（Phase 0 用不到；`doctor` 只檢查 ≥3.10） |
| 字型子集化 | `uvx --from fonttools[woff]==4.69.1 pyftsubset`（MIT） |

## 2. 實測結果

| 指令 | 對象 | 結果 |
| :--- | :--- | :--- |
| `hyperframes check` | 中文＋空白路徑 `tmp/.../探針 probe/` 的最小 `hf-seek` 頁 | ✅ 跑完 9 個取樣、版面／動態／對比皆有實際取樣 |
| `hyperframes snapshot --at …` | 同上 | ✅ PNG＋`contact-sheet.jpg`，CJK 字形正確（Noto Serif TC） |
| `hyperframes render -o "…/探針 輸出.mp4"` | 同上（4 s） | ✅ H.264 1920×1080、30 fps、4.000 s；8.5 s 完成 |
| `enargeia check fixtures/smoke --theme all` | 冒煙範本 paper / obsidian | ✅ 兩者 PASS，**0 error、0 warning**（只剩 `audio_none` info） |
| `enargeia render fixtures/smoke --theme all --quality draft` | 8.4 s 範本 | ✅ 兩支 MP4：h264、1920×1080、30/1、252 frames、8.400 s；兩主題合計約 25 s |
| `hyperframes snapshot --at 0,1.6,4.2,6.4,8.3` | 兩主題 | ✅ 逐格目視檢查過（HUD、emerge、主角公式、註腳、字幕切換） |
| MP4 抽格（ffmpeg `-ss 3.3 / 7.6`） | 兩主題 | ✅ 與 snapshot 一致，emerge 由移動中的資料點長出 |

產出的 MP4、PNG 都在 gitignore 覆蓋的 `fixtures/smoke/renders/`、`fixtures/smoke/dist/`、`tmp/` 裡，沒有 commit。

## 3. 坑與原因

### 3.1 Chrome sandbox 起不來（本機環境問題，非 HyperFrames 版本問題）

- **症狀**：第一次 `check` 回 `check_runtime_failure: Requesting main frame too early!`，log 出現 `browserGpuMode probe → software (probe failed (Chrome exited … exit code 2147483651))`。直接跑 `chrome-headless-shell.exe --headless --dump-dom …` 得到 `GPU process exited unexpectedly: exit_code=-2147483645`（`0x80000003`）→ `FATAL … GPU process isn't usable`。
- **排除過程**：
  - 加 `--no-sandbox` 就正常 → 是 sandbox 子程序的問題。
  - 從 Orca 另開的 pwsh terminal 跑 `enargeia doctor`，結果一樣 → 不是只有 agent shell 才會這樣。
  - 系統 Edge 158（同一個 Chromium milestone）開著 sandbox 也正常 → 不是 Chromium 158 本身跟 OS 不相容。
  - **把同一份 `chrome-headless-shell` 複製到 worktree 的 `tmp/`，開著 sandbox 也正常；再複製回 `%USERPROFILE%\.cache\` 底下就又壞掉。**
- **根因**：`%USERPROFILE%\.cache` 有被其他 sandbox 工具加上的明確 ACL（`CodexSandboxUsers`、兩個 AppContainer SID 的 FullControl、兩個本機帳號 SID），底下的檔案全部繼承。Chrome 的 sandbox 子程序（GPU／renderer）從這個位置啟動就會崩潰。HyperFrames 預設把 Chrome 下載到 `~/.cache/hyperframes/chrome/`，所以中招。
- **解法（擇一）**：
  1. **保留 sandbox（建議）**：`HYPERFRAMES_CACHE_DIR` 指到一個沒有繼承那些額外 ACL 的資料夾，再跑 `npx hyperframes browser ensure`。**實測過的位置**是 worktree 底下的 `tmp/phase0-smoke-2026-12/hf-cache`：`doctor` 顯示 `(sandbox ok)`、`check` PASS、`render` 正常、`npm test` 29/29。注意 `%LOCALAPPDATA%` 在這台機器上也有同一組額外 ACE，**沒有實測**，不能保證可以用。換位置後請跑 `node bin/enargeia.mjs doctor`，確認 chrome 那一行顯示 `(sandbox ok)`。
  2. **關掉 sandbox**：`$env:HYPERFRAMES_CHROME_SANDBOX = "0"`（HyperFrames 的官方開關；`tests/helpers.mjs` 也照這個變數加 `--no-sandbox`）。我們只載入本機自己產生的頁面，風險低，但還是優先用解法 1。
  3. 修正 `%USERPROFILE%\.cache` 的 ACL：會影響其他工具，**需要擁有者決定**，這次沒有動。
- `enargeia doctor` 會先用 sandbox 啟動 Chrome 探測一次，失敗再試 `--no-sandbox`，並印出上面的建議。

### 3.2 HyperFrames lint 對「非 GSAP」runtime 的要求

| lint 結果 | 原因 | 我們的處理 |
| :--- | :--- | :--- |
| ✗ `missing_timeline_registry`／⚠ `missing_data_no_timeline` | 沒有註冊 `window.__timelines`；而且不加 `data-no-timeline` 的話，每次 render 會先等 45 s | 根元素加 `data-no-timeline`，改用官方的 **`hf-seek` 協定**（`window.addEventListener("hf-seek", e => seek(e.detail.time))`） |
| ✗ `requestanimationframe_in_composition`、✗ `non_deterministic_code: performance.now()` | 靜態 lint 只要在 composition 的 script 裡看到這兩個字就擋，就算有 gate 包住也一樣 | runtime 拆成 **`film.js`**（純 `seek(t)`，沒有時鐘）跟 **`shell.js`**（rAF 播放、鍵盤、進度條）。HyperFrames composition 只放 `film.js` |
| ⚠ `css_transition_used` | 播放器外框的 CSS `transition` | 外框 CSS（`shell.css`）只放進播放器 |
| ✗ `font_family_without_font_face`（系統字型，例如 `Microsoft JhengHei`） | 雲端／其他機器上沒有這個字型 | build 時把本機的 Noto Serif/Sans TC（SIL OFL）**子集化成 woff2 data URI** 內嵌（約 80 + 56 KiB）；沒有 `uvx` 時退回 `local()`，lint 會降成 ⚠ `font_face_local_only` |
| ✗ `contrast_aa_failure`：`ILLUSTRATIVE` 2.91:1 | paper 的 change orange `#C8741A` 放在 24 px 粗體上，達不到 3:1 | 新增 `--flag: #9A5A14` token 給標籤用；change orange 本身不動 |
| ⚠ `text_below_floor`（28 px） | HyperFrames 的手機可讀下限是 28 px，比 EXPLAINER-STANDARD 的 24 px 嚴格 | HUD 章節標籤跟註腳改用 `--fs-meta: 28px`；24 px 仍是整體最低值 |
| ⚠ `negative_z_index` | 螢光筆底色用了 `::before { z-index:-1 }` | 改成 `background-size` 由左往右掃，不用 z-index |
| ⚠ `composition_file_too_large`（>500 行） | runtime 全部 inline | composition 改成資料夾：`index.html` + `enargeia.css` + `film.js`；單檔播放器照樣維持全部 inline |
| ⚠ `first_frame_empty` | 第 0 格只有背景 | HUD 章節＋標題、字幕、註腳在 t=0 直接全亮，不做淡入 |

### 3.3 其他 Windows 細節

- **中文＋空白路徑**：`check`、`snapshot`、`render -o "…/探針 輸出.mp4"` 都正常。
- **專案資料夾外的 script 會被丟掉**：專案資料夾外的 `.js` 預設不會進 render（要加 `--include-outside-files`）。所以 build 把 `film.js` 複製進 composition 資料夾，不用相對路徑去引用 repo 裡的 runtime。
- **遙測與全域 skill 安裝預設是開的**：`hyperframes init` 不加 `--skip-skills` 的話，會把 skills 裝到 `~/.claude/skills`；CLI 也預設回報遙測。`src/hyperframes.mjs` 呼叫時一律帶 `HYPERFRAMES_NO_TELEMETRY=1`、`DO_NOT_TRACK=1`、`HYPERFRAMES_NO_UPDATE_CHECK=1`、`HYPERFRAMES_SKIP_SKILLS=1`（呼叫端已經自己設定的話不會覆蓋）。
- **授權盤點**（`package-lock.json`，共 128 個套件）：MIT 82、Apache-2.0 21、ISC 6、BSD-3 2、CC0 1、0BSD 1；另有 14 個 `@img/sharp-*`／`sharp-libvips-*` 的預編譯二進位是 **LGPL-3.0-or-later**，經由 `hyperframes` 間接帶進來。我們只是相依、動態載入，沒有複製或修改它們的程式碼，所以 enargeia 用 MIT 發佈沒有衝突。不過正式發佈前，應該在 NOTICE 裡寫明這一點。repo 裡沒有任何 PolyForm 的程式碼。
- `hyperframes doctor`：Docker 已安裝但沒在跑，所以 **`--docker` 確定性 render 這次沒測**。
- sandbox 正常時 render 走 `hardware gpu` capture；sandbox 壞掉時 GPU probe 失敗，會退回 software。

## 4. 架構決定（Phase 0 實作）

- `enargeia build <dir> --theme paper|obsidian|all` 產出兩個目標：
  - `dist/<theme>/index.html`：**單檔離線播放器**（字型、主題、`film.js`、`shell.js` 全部 inline），雙擊就能看。
  - `dist/<theme>/hyperframes/`：**HyperFrames composition**（只有 `film.js`），給 `check`／`snapshot`／`render` 用。
- `tests/seek.test.mjs` 驗證兩個目標在 12 個取樣時間點的 DOM 狀態**逐字相同**，所以 render 出來的就是播放器裡看到的。

## 5. 重現指令

```powershell
cd C:\Users\Ch1nYu\orca\workspaces\enargeia\enargeia-phase0
npm install
# 這台機器的 ~/.cache ACL 會擋 Chrome sandbox：二選一（見 §3.1）
$env:HYPERFRAMES_CACHE_DIR = "<沒有額外 ACL 的資料夾>"; npx hyperframes browser ensure
# 或：$env:HYPERFRAMES_CHROME_SANDBOX = "0"
node bin/enargeia.mjs doctor
npm test
npm run check:smoke
npm run render:smoke
```

## 6. 對 Phase 1 的建議

1. **數學排版**：主角公式目前是 HTML＋`<sub>/<sup>`，`pᵢ²` 的上下標疊放很粗糙。Phase 1 改成 build 時把 KaTeX 預先算好再 inline（MIT），字型一樣子集化內嵌，HyperFrames 的 lint 也不會再抱怨字型。
2. **`audit.mjs` 直接沿用測試裡的檢查**：`tests/seek.test.mjs` 已經有分區（header／stage／caption／footnote）、字級下限、禁卡片（border／shadow）、決定性這幾項，抽成 `enargeia audit <dir>` 就好，再加主體面積 ≥50% 跟 WCAG 檢查。HyperFrames `check` 的 contrast／craft pass 可以當第二道關卡。
3. **Contact sheet**：`hyperframes snapshot --at … ` 本來就會產 `contact-sheet.jpg`，`--review` 也有轉場接縫條。先評估能不能直接拿來用，再決定要不要自己寫 `contact_sheet.py`。
4. **emerge 的來源座標**：目前用 offset 幾何（不受 transform 影響），再加上來源 actor 在同一個 t 的位移；如果來源的**父層**有縮放，就沒算進去。等 primitives 有巢狀縮放時再補。
5. **字型可攜性**：內嵌子集要靠本機裝了 Noto Serif/Sans TC（OFL）跟 `uvx`。CI 或別台機器要先裝好，或者把字型檔 vendor 進 repo（要附 OFL 授權）。
6. **確定性 render**：Docker 模式（`--docker`）這次沒測（Docker daemon 沒開）。正式交付前，用 Linux／Docker 再跑一次，比對 frame hash。
7. **字幕時間軸**：`scene.json` 已經支援獨立的 `captions[{start,end,text}]`，Phase 2 的 `timing.json` 可以直接灌進來，不用改 runtime。
8. **本機 ACL**：要不要修 `%USERPROFILE%\.cache` 的 ACL，或統一設定 `HYPERFRAMES_CACHE_DIR`，由擁有者決定（§3.1）。
