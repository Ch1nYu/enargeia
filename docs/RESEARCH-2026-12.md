# Reference Research & Open-Source Benchmark (2026-12-08)

Research baseline gathered before starting the `enargeia` overhaul of `explainer-lab`.

---

## 1. Teardown: `@thdxr` Multi-Agent Explainer Videos

Source thread: `https://x.com/thdxr/status/2129958588185735579` (2026-12-07)
Analyzed outputs:
- **Video A — How to be a good cook (4:53)**: `https://x.com/thdxr/status/2129980610735194385`
- **Video B — Model Distillation (5:07)**: `https://x.com/thdxr/status/2129986475466858872`

Workflow described by author: *"had 20 agents research this and another one make a video out of it."*

### Patterns Worth Adopting
1. **Deep multi-angle research → ruthless one-fact-per-beat compression**:
   - *Distillation* spans 2015–2026 primary sources (Hinton 2015 MNIST 67 vs 146 errors & 98.6% unseen-3s, DistilBERT, Gudibande 2023 style-vs-substance regression, DeepSeek-R1 800k traces / 28.9% vs 9.3%, Qwen3 17,920 GPU-hours, Cloud 2025 subliminal owl transfer 12% → >60%, Anthropic 2026 16M-exchange report & 80.4% vs 71.8% hidden CoT).
   - Never dumps research; keeps one sharp contrast or empirical fact per 10–15 s beat.
2. **Epistemic honesty & quiet inline micro-citations**:
   - Spoken script stays crisp and conversational; subtle monospace footnotes at the bottom carry citations (`ARXIV 1503.02531`, `Gudibande et al., 2023`, `one square = 200 GPU-hours`).
   - Explicitly flags synthetic charts (`ILLUSTRATIVE SCORES`) and unverified vendor claims (`the labs' own figures; not independently verified`).
3. **Minimal persistent chapter HUD with topic-themed indicators**:
   - Top-left: `01 THE IDEA` / chapter label.
   - Top-right: 5–6 compact dots (water droplets in *Distillation*, checkmarks in *Cooking*). Far less clutter than wide text rails.
4. **Topic-adaptive editorial themes + concrete data metaphors**:
   - Warm parchment/editorial theme (`~#EDE9DA` + terracotta/sage + serif/small-caps/handwritten annotations) matches our approved `paper` standard.
   - Dark technical editorial theme (`#0B0E11` + orange Teacher / mint Student) keeps strict semantic identity across all 6 chapters.
   - Quantitative visualization primitives: exact dot grids (67 error dots), unit waffle bars (`one square = 200 GPU-hours`), temperature gauge linked to softmax bar morphing, token-level teacher grading strip.
5. **Audio polish layer (highest ROI gap in old `explainer-lab`)**:
   - Genre-matched low-volume BGM ducked under narration.
   - Clean chapter transition chimes + subtle diegetic micro-foley (water drops, dial clicks, pan sizzle).
   - Intentional 0.5–1.0 s scripted pauses before conceptual twists.

### Weaknesses to Avoid
- Skips formal step-by-step math derivation (keep `explainer-lab`'s ≥64px hero formulas and `=`-aligned derivations for CS/math study).
- Occasional awkward line breaks (orphan words) and bottom subtitles duplicating centered pull-quotes verbatim.

---

## 2. Open-Source Ecosystem Benchmark (Verified 2026-12-08)

| Repository | Stars / License | Primary Value | How Enargeia Uses It |
| :--- | :--- | :--- | :--- |
| `heygen-com/hyperframes` | 97k★ / Apache-2.0 | Deterministic HTML/CSS/GSAP → MP4 engine (`v0.10.x` fixes Windows paths, large-timeline stalls, sub-comp transitions) | **Core render dependency** (upgrade from `0.8.174`). |
| `Vincentwei1021/anything2explainer` | 3.9k★ / PolyForm Noncommercial | 9-stage agent skill for 2–8 min topic explainers, 4 user checkpoints, parallel shot building, quantitative `frame_metrics.py` QC | **Methodology inspiration only** (no code copied due to noncommercial license). |
| `Vincentwei1021/video-talkcraft` | 2.7k★ / PolyForm Noncommercial | Local Chinese/English word-level forced alignment (`FireRedASR2-CTC`, 20–40 ms median error), 3×4 contact-sheet QA (~75% token reduction), segmented per-shot caching/re-render, parametric recipe-card catalog | **Methodology inspiration only** (adopt concepts independently under MIT). |
| `anymotion-agent/anymotion` | 88★ / MIT | `preview_frames` + `check_composition` sharing one `window.seek(t)` contract | **Reference** for deterministic audit-to-render parity. |
| `LaplacianAI/manimvox` | 9★ / MIT | `FACTS.md` citation-first workflow, WCAG 2.1 contrast gate, multi-engine TTS abstraction (offline Kokoro default) | **Direct reference** for facts gate, contrast check, and TTS adapter design. |
| `iart-ai/motion-skills` | 2.8k★ / MIT | Modular packaging of motion/data-viz skill packs | **Reference** for clean Agent Skill structure. |
| `liqvidjs/liqvid` | 822★ / MIT | Timeline-synced interactive web videos (pausable interactive widgets inside video) | **Phase 2+ exploration** for bridging `enargeia` with `lykeion` interactive Labs. |
| `TIGER-AI-Lab/TheoremExplainAgent` / `showlab/Paper2Video` | 1.5k★ / 2.4k★ / MIT | Academic evaluation rubrics & long-form planning for STEM/paper explainers | **Reference** for pedagogical QA rubric. |

### Key Architecture Decision
Stay on **HTML / CSS / SVG / GSAP + HyperFrames** rather than migrating to Remotion:
- Zero React bundling overhead and much lower LLM syntax/lifecycle error rate.
- Output doubles as an offline, interactive-ready HTML player (MP4 export optional).
- Keeps clean MIT/Apache-2.0 licensing compatible with public release alongside `philomatheia` and `lykeion`.
