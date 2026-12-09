# Bundled sound effects — credits and license

Every clip in this folder is a real recorded/produced sound effect by **Kenney
(Kenney Vleugels, www.kenney.nl)**, released under **CC0 1.0 Universal (Public
Domain Dedication)**. Nothing here is synthesised by Enargeia.

- Upstream pack: Kenney **Interface Sounds** 1.0 (created 2020-02-11) —
  https://kenney.nl/assets/interface-sounds
- Retrieved from the lossless Godot repackaging by Hugo Locurcio (Calinou):
  https://github.com/Calinou/kenney-interface-sounds
  (commit `4596a49eaf5a533948d49a47467f606bcdea70ff`, folder
  `addons/kenney_interface_sounds/`; its `LICENSE.txt` states
  "License: (Creative Commons Zero, CC0) http://creativecommons.org/publicdomain/zero/1.0/").
- Kenney **UI Audio** (https://github.com/Calinou/kenney-ui-audio, also CC0 1.0)
  was inspected as well; no clip from it was selected.

Credit to Kenney is appreciated but not required by CC0.

## Processing

Each selected clip was downmixed to mono, resampled to 48 kHz, its trailing
silence trimmed (with a 20 ms fade-out), peak-normalised to about −3 dBFS and
encoded as Ogg Vorbis (`-q:a 5`) with ffmpeg. No other change was made.
Total size of the 10 clips: 50.6 KB (whole folder incl. this file and
`audition.html`: about 60 KB).

## Mapping

| File | Category | Duration | Upstream file (Interface Sounds) |
|---|---|---|---|
| `chapter-soft.ogg` | chapter | 0.316 s | `confirmation_001.wav` |
| `chapter-glass.ogg` | chapter | 0.292 s | `glass_001.wav` |
| `chapter-bong.ogg` | chapter | 0.132 s | `bong_001.wav` |
| `click-soft.ogg` | emphasis | 0.041 s | `click_003.wav` |
| `tick-light.ogg` | emphasis | 0.055 s | `tick_004.wav` |
| `tap-glass.ogg` | emphasis | 0.124 s | `glass_005.wav` |
| `pop-subtle.ogg` | emphasis | 0.202 s | `drop_002.wav` |
| `pluck-light.ogg` | emphasis | 0.112 s | `pluck_001.wav` |
| `switch-clean.ogg` | step | 0.168 s | `switch_002.wav` |
| `select-soft.ogg` | step | 0.062 s | `select_002.wav` |

Selection was made from measured duration, peak/RMS and spectral centroid
(warm, short, non-arcade candidates), not by ear. Open `audition.html` to
listen and pick favourites before using them in a film.

## License: CC0 1.0 Universal

> **CC0 1.0 Universal (CC0 1.0) — Public Domain Dedication**
>
> The person who associated a work with this deed has dedicated the work to
> the public domain by waiving all of his or her rights to the work worldwide
> under copyright law, including all related and neighboring rights, to the
> extent allowed by law.
>
> You can copy, modify, distribute and perform the work, even for commercial
> purposes, all without asking permission.
>
> In no way are the patent or trademark rights of any person affected by CC0,
> nor are the rights that other persons may have in the work or in how the
> work is used, such as publicity or privacy rights. Unless expressly stated
> otherwise, the person who associated a work with this deed makes no
> warranties about the work, and disclaims liability for all uses of the work,
> to the fullest extent permitted by applicable law. When using or citing the
> work, you should not imply endorsement by the author or the affirmer.

Full legal code: https://creativecommons.org/publicdomain/zero/1.0/legalcode
