# RPG character credits

The Forreca cast uses seven locally bundled, rigged fantasy characters by **Kay Lousberg** ([KayKit](https://kaylousberg.com/)), all released under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Original license notices accompany the game in `public/models/LICENSE-KayKit-Adventurers.txt` and `public/models/LICENSE-KayKit-Skeletons.txt`.

## Official sources

- **Knight, Mage, Rogue, Rogue_Hooded, Barbarian**: [KayKit Adventurers 1.0](https://github.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0/tree/672074b73ba276876a19e8816ecdc5241817ab47), commit `672074b73ba276876a19e8816ecdc5241817ab47`. [Upstream CC0 license](https://github.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0/blob/672074b73ba276876a19e8816ecdc5241817ab47/LICENSE.txt).
- **Skeleton_Mage, Skeleton_Warrior**: [KayKit Skeletons 1.0](https://github.com/KayKit-Game-Assets/KayKit-Character-Pack-Skeletons-1.0/tree/15b62b9bad122f72926c10fb14d622c73819fa54), commit `15b62b9bad122f72926c10fb14d622c73819fa54`. [Upstream CC0 license](https://github.com/KayKit-Game-Assets/KayKit-Character-Pack-Skeletons-1.0/blob/15b62b9bad122f72926c10fb14d622c73819fa54/LICENSE.txt).

Downloaded on 2026-11-27. Source URLs, original/processed sizes and SHA-256 hashes are recorded in `public/models/manifest.json`.

## Preparation and runtime changes

Prepared with **glTF-Transform 4.5.1**: unused action clips, animation channels/samplers and orphan keyframe accessors were removed; hand-held weapon/accessory meshes were removed so characters can hold cards. Character geometry, weighted skins, joint hierarchy and original atlas textures remain. No geometry quantization or lossy texture conversion was applied.

Original seven files total **27,700,644 bytes**; prepared files total **1,894,440 bytes**. Each source loads once, with shared geometry/textures and independent cloned skeletons. Forreca adds room-sized head/hand proportions, seated leg IK, card-holding arm IK, idle poses and official game-result reactions. A seeded mixed roster uses the canonical player index: characters are consistent between observers and vary between matches. The secret Joana seat uses the mage class.

| Bundled file | Bytes | SHA-256 |
| --- | ---: | --- |
| Knight.glb | 271,376 | `a7927264cf01f25258f076087bed8abeefdf139f6d01530e22bbe9f4a7d6db7a` |
| Mage.glb | 249,936 | `5d2c47a52a1bf65c9c8bc41cb9be20cd0080b580eac2f7585abd68c980a3a288` |
| Rogue.glb | 244,020 | `f3b337d5cd7e757a5629e0401d4a60f6953e67f7e74f9ba35e07d921e185a3fd` |
| Rogue_Hooded.glb | 225,596 | `a3bf71853c237024aa698c215c01e3d005cfd48df74efbbff92f1368db966859` |
| Barbarian.glb | 266,512 | `0ef8a3590ccb53eb2baaeea40c43df15062f0f9126c3a997de54f6f0103f9d91` |
| Skeleton_Mage.glb | 267,656 | `afe5d36c7ba5c1489eea84826ac7d744683e606c2c6355d61eb69b58fea03860` |
| Skeleton_Warrior.glb | 369,344 | `819b64363eabd56a8f97f71ee8e929a5a3ecf2612a682f63539f442dce13aff1` |

No character is fetched from a third-party CDN during play.
