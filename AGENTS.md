# Enargeia — Agent Guidelines

Enargeia is the clean-slate successor and full overhaul of `C:\active\proj\explainer-lab`.

## Core Principles

1. **One subject per beat, zero card walls**: Compose every step around a single visual focal point (≥50% of the stage). Keep the approved visual discipline from `explainer-lab/EXPLAINER-STANDARD.md`: no boxed panels, no gradient-text gimmicks, no drop shadows, and strict semantic color roles.
2. **Verify numbers and facts before animation**:
   - Every factual claim belongs in `FACTS.md` with its primary source URL or paper reference.
   - Every computed number or derivation must be recomputed by a script.
   - Synthetic teaching numbers must be explicitly marked as illustrative on screen.
3. **Pilot before rollout (Gate G3)**: Always build and get owner approval on a short pilot segment (or first scene) before scaling to a full multi-chapter video.
4. **Decouple audio from visuals**: Cache TTS per line/hash and dry-run costs before any paid API call. Visual iteration should never re-bill audio.
5. **Visual inspection is mandatory**: Automated geometry/overlap/WCAG checks are necessary but not sufficient. Always generate 3×4 contact sheets at transition anchors and end-of-step frames for visual review.

## License & Attribution Hygiene

Enargeia is planned for public **MIT** release (matching `philomatheia` and `lykeion`).
- **Safe to depend on / reference implementation**: Apache-2.0 (`heygen-com/hyperframes`), MIT (`anymotion-agent/anymotion`, `LaplacianAI/manimvox`, `iart-ai/motion-skills`, `liqvidjs/liqvid`, `TIGER-AI-Lab/TheoremExplainAgent`, `showlab/Paper2Video`).
- **Methodology study ONLY (do NOT copy code, prompts, or assets)**: PolyForm Noncommercial repositories (`Vincentwei1021/anything2explainer`, `Vincentwei1021/video-talkcraft`).

## Legacy Reference (Read-Only)

Do not modify files inside `C:\active\proj\explainer-lab`. Consult it as read-only reference for proven patterns:
- `C:\active\proj\explainer-lab\EXPLAINER-STANDARD.md` — visual tokens, type scale, approved paper standard
- `C:\active\proj\explainer-lab\PLAN.md` — midterm retro and G3 gate design
- `C:\active\proj\explainer-lab\attention-compare\B-video\PLAN-steady.md` — identity continuity, origin transitions (`emerge`/`draw`/`morph`), and persistent HUD ideas
- `C:\active\proj\explainer-lab\midterm-anim\pilot.html` — approved visual quality baseline

## Platform Constraints

- Primary development OS: Windows (PowerShell 7 / Node 22+ / Python 3.10+ / ffmpeg).
- Always read and write files with explicit UTF-8 encoding.
- Keep zero-paid-API local paths working by default (local/offline TTS or explicitly approved credit-funded TTS only; never clone the owner's voice).
