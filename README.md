# Enargeia

Enargeia 是一套自動化教學講解動畫影片引擎。用 HTML 和 SVG 編排場景，用 JSON 定義章節和時間軸，再由命令列產生可離線播放的 HTML 和 HyperFrames 專用的影片合成頁。你可以拖動進度條檢查動畫，也可以把同一個場景輸出成 MP4。

## 製作流程

1. **編排畫面。** 在 `scene.html` 寫場景，在 `scene.json` 設定章節、步驟、字幕或註腳。引擎在建置時用 KaTeX 排公式，也提供公式推導、單位格、分佈圖和流程圖等元件。示意資料可以用註腳標示。範例中的吉尼不純度與 softmax 數值由測試重算。 [場景與元件寫法](docs/PRIMITIVES.md)
2. **加入旁白。** 在可選的 `narration.json` 寫台詞、停頓和 `@cue「關鍵詞」`。 `tts` 按引擎、音色、語速和台詞快取聲音，改一行就能重用其他行。 `align` 產生 `timing.json` 和 `captions.json`，讓場景動作跟著旁白時間走。預設先用語音引擎給的時間邊界，其次用音量判斷停頓，最後採用會標記在報告中的比例估算。 `mix` 預設保留純旁白與自然停頓，也可加上實際音檔作為音效或背景音樂。 [旁白格式與對齊方式](docs/PHASE2.md) · [混音與音效](docs/PHASE2.5.md)
3. **審計兩套主題。** 用 `audit --theme all` 跑淺色 `paper` 和深色 `obsidian`。引擎用 `window.seek(t)` 跳到取樣影格，檢查文字與圖形碰撞、轉場穿越、字幕安全區、字級、WCAG 對比、構圖留白與重心，也比對播放器和影片合成頁的場景狀態。 `shots` 從轉場和步驟末端取樣，輸出 3×4 縮圖表供人工逐格檢查。 `check` 另外執行 HyperFrames 的檢查。 [構圖與字幕審計](docs/COMPOSITION-CAPTIONS.md)
4. **交付。** `build` 產生離線播放器和 HyperFrames 合成頁。 `render` 用 HyperFrames 輸出 MP4，有混音時一併加入音軌。

### 中文字幕怎麼斷行

字幕以 `Intl.Segmenter` 的 `zh-TW` 詞界為基礎，再合併內建的機器學習與統計詞彙、台詞中的 cue、數字和單位，以及 `narration.json` 的 `terms`。例如可保護「KL 散度」和「250 ms」。分段時優先在標點切開，也會避開拆散短列舉或把語助詞留到下一張。要指定切點，可以在台詞加 `[br]`。

`align` 和 `audit` 也會驗證字幕切點，抓出切在詞中、技術名詞中或不合適的語助詞邊界等問題。 [斷詞與驗證規則](docs/COMPOSITION-CAPTIONS.md#captions-srccaptionsmjs)

## 環境需求

- Node.js 22.19.0 以上和 npm。
- `ffmpeg` 和 `ffprobe`，可從 `PATH` 執行。
- Chrome Headless Shell 供瀏覽器檢查與渲染。首次執行 `npm run doctor` 時，會視需要準備 HyperFrames 使用的 Chrome。
- 若要把中文字型嵌入成品，請安裝 Noto Serif TC、Noto Sans TC 與提供 `uvx` 的 uv。預設會嘗試用 fontTools 做字型子集化，缺少工具或字型時會退回本機字型。
- 下面的旁白範例使用 Windows SAPI。要重現中文讀音，請先準備可供 SAPI 使用的中文語音。選用 Kokoro 或 faster-whisper 時需另外準備對應的 Python 套件，`doctor` 會檢查 Python 3.10 以上。

## 快速開始

在 Enargeia 的 repo 根目錄執行。先建置 15 秒的 softmax 溫度範例。

```powershell
npm ci
npm run doctor
npm run build:primitives
```

用瀏覽器開啟 `fixtures/primitives/dist/paper/index.html` 或 `fixtures/primitives/dist/obsidian/index.html`。按空白鍵播放或暫停，用左右方向鍵跳一秒，或拖動進度條檢查指定畫面。合成頁在各主題輸出目錄的 `hyperframes/`。

```powershell
npm run audit:primitives
npm run shots:primitives
npm run check:primitives
node bin/enargeia.mjs render fixtures/primitives --theme paper --quality draft
```

審計報告在 `fixtures/primitives/checks/audit-report.md`，縮圖表在 `fixtures/primitives/shots/<theme>/sheet-01.jpg`，影片在 `fixtures/primitives/renders/paper.mp4`。

### 跑一次 Windows 離線旁白

```powershell
npm run voiced:dry-run
npm run voiced:audio
npm run audit:voiced
npm run check:voiced
npm run render:voiced
```

`voiced:audio` 依序執行 `tts`、`align` 和 `mix`。在沒有 SAPI 的環境，可以先用 `node bin/enargeia.mjs tts fixtures/voiced-smoke --engine fake` 產生測試音，再分別執行 `align` 和 `mix`。 `fake` 供測試與排版使用。

付費的 Gemini 語音是選用項目。 `tts --engine gemini --dry-run` 會列出未快取的行數、字元數和估價。實際合成未快取的台詞時需要 API 金鑰和 `--yes`。 [語音引擎與費用檢查](docs/PHASE2.md)

### 跑測試

```powershell
npm test
```

這會執行完整的 Node.js 測試套件，涵蓋建置、瀏覽器、語音、字幕、混音和 HyperFrames 整合。

## 範例與實測成本

| 範例 | 內容 |
| --- | --- |
| [`fixtures/smoke`](fixtures/smoke/) | 9.6 秒無旁白短片，用紅藍糖果解釋吉尼不純度。 |
| [`fixtures/primitives`](fixtures/primitives/) | 15 秒 softmax 溫度短片，用同一個例子展示四種場景元件。 |
| [`fixtures/voiced-smoke`](fixtures/voiced-smoke/) | 吉尼不純度的台灣華語旁白版。場景事件跟著 cue 對齊。 |

在 Windows 11 上用 SAPI Microsoft Yating 測量 `voiced-smoke`，5 行共 97 字元，第一次合成約 1.1 秒，API 費用 US$0.0000。第二次執行命中全部 5 行快取。旁白時間軸長 30.145 秒。當時的 paper 草稿輸出約花 21 秒，輸出為 1920 × 1080 的 H.264 影片與 AAC 音軌。這些耗時和片長是該次實測紀錄。 [Phase 2 實測](docs/PHASE2.md#7-results) · [純旁白混音複測](docs/PHASE2.5.md#results)

## 目錄

| 路徑 | 內容 |
| --- | --- |
| `bin/` | `enargeia` CLI 入口。 |
| `src/` | 建置、字型、排版、構圖審計、字幕、語音與混音。 |
| `runtime/` | 可定位到指定時間的場景 runtime 與離線播放器介面。 |
| `themes/` | `paper` 與 `obsidian` 的色彩和字體設定。 |
| `fixtures/` | 三個可重建的教學動畫範例。 |
| `assets/sfx/` | Kenney 的 10 個 CC0 音效與試聽頁。 |
| `tests/` | Node.js 測試與瀏覽器、渲染整合測試。 |
| `docs/` | 場景寫法、審計規則、架構規劃與各階段實測。 |

## 同系列專案

Philomatheia 用來規劃課程、追蹤先備知識與學習進度。Lykeion 把講義做成有互動實驗和測驗的單檔學習網站。Enargeia 專注在有時間軸的講解動畫。 [philomatheia](https://github.com/Ch1nYu/philomatheia) · [lykeion](https://github.com/Ch1nYu/lykeion)

## 授權與致謝

Enargeia 的原始碼採 MIT 授權。影片渲染使用 HyperFrames，公式排版使用 KaTeX，瀏覽器檢查使用 Puppeteer。隨附音效取自 Kenney 的 Interface Sounds，以 CC0 1.0 提供。相依套件、字型與音效各自的授權請參閱附檔。 [MIT 授權](LICENSE) · [第三方授權](NOTICE) · [音效來源](assets/sfx/CREDITS.md)
