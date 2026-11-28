# Character and room assets

The game bundles eleven rigged GLBs in `public/cast`. Each match deals a different class to each opponent. Joana has her own character model. The first-person seat contains the player’s cards.

## Human characters

The faces, bodies, original garments, skin weights and photographic maps come from Microsoft Rocketbox. Forreca fits the costumes to the individual bodies, smooths the silhouettes, and exports each character in meters with embedded material maps. The avatars use the MIT license. The source model identifiers and redistribution notices are distributed with the game. [Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox) · [Cast credits](./public/cast/CREDITS.txt) · [License](./public/cast/LICENSE-Rocketbox.txt)

Joana uses Female_Adult_04 with an aged facial texture, dark honey-blond hair, and a red knit cardigan. The embroidered chest mark uses Internacional’s white SCI monogram. [Club monogram](https://internacional.com.br/img/sci-simbolo-branco.svg)

<details>
<summary>Joana’s facial texture · ImageGen edit prompt</summary>

Edit the supplied 1024×1024 UV diffuse texture atlas in place. Joana is a 75-year-old white Brazilian grandmother with warm fair skin, natural forehead lines, crow's feet, soft jowls, smile lines and muted burnt-gold blond hair with darker honey roots. No glasses. Preserve the precise UV silhouette, coordinates of the lips, empty eye sockets, ears, hair, teeth, eyeball and bun islands, and the black background. Keep mouth closed and neutral, flat photographic albedo, no scene, labels or lighting changes.

</details>

## Skeleton necromancer

The skeleton uses bones and teeth from **BodyParts3D - The Database Center for Life Science - CC-BY-SA 2.1 Japan** and **Z-Anatomy - The libre 3D atlas of anatomy - CC-BY-SA 4.0**. Forreca reduces the mesh density, binds the individual bones to a poseable skeleton and adds a hood and mantle. The adapted `necromancer.glb` is available under CC BY-SA 4.0. [BodyParts3D](https://dbarchive.biosciencedbc.jp/en/bodyparts3d/) · [Z-Anatomy](https://github.com/Z-Anatomy/Models-of-human-anatomy) · [Adaptation license](https://creativecommons.org/licenses/by-sa/4.0/)

## Room and materials

The lounge uses Greg Zaal’s **Fireplace** panorama and HDR lighting, released by Poly Haven under CC0. Forreca grades the panorama, projects it onto a grounded enclosure, places a modeled CRT television on its wooden cupboard, and adds modeled furniture that receives shadows. The display panorama and reflection map are packaged in `public/room`. The six cube faces in `public/room/cube` project the same photograph in browsers without WebGL. [Fireplace](https://polyhaven.com/a/fireplace) · [CC0](https://creativecommons.org/publicdomain/zero/1.0/)

The built-in ImageGen tool generated the surface atlas. Its room swatches are packaged as `walnut.webp`, `saddle.webp`, `felt.webp`, `kilim.webp` and `patina.webp`. The costume swatches are embedded in the GLBs.

The supporter flag above the painting uses the crest of Sport Club Internacional on a woven red and white field. [Club crest](https://internacional.com.br/img/sci.svg)

The sign painter’s headings use Germania One by John Vargas Beltrán. The figures and secondary lettering use Old Standard TT Bold. Both fonts ship locally under the SIL Open Font License 1.1. [Germania One](https://github.com/google/fonts/tree/main/ofl/germaniaone) · [License](./public/room/GermaniaOne-OFL.txt) · [Old Standard TT](https://github.com/google/fonts/tree/main/ofl/oldstandardtt) · [License](./public/room/OldStandard-OFL.txt)

The signs and the CRT’s table broadcast share a walnut panel with a hand-painted foliate border. The built-in ImageGen tool generated the material. [Sign texture](./public/room/tavern-sign.webp)

<details>
<summary>Walnut sign generation prompt</summary>

A square orthographic material scan for a medieval tavern sign in a realistic 3D game. One exceptionally well-made old dark walnut sign fills the image edge to edge, viewed exactly straight on. The frame rails meet in neat hand-cut mitres. On the thin outer frame and tiny corner spandrels, a sign painter has brushed a restrained medieval botanical foliate pattern in mellow gold ochre, dusty oxblood red and muted olive, with split leaves, small diamond buds, narrow double pinstripes and discreet square-headed iron pins. Keep all ornament within the outermost ten percent. The entire middle eighty percent is entirely blank dark brown waxed hardwood, fine mostly horizontal grain and subdued hand-planed undulations, a quiet surface ready for light painted lettering. Warm, well maintained, time-polished and subtly imperfect. Photographic albedo texture, even diffuse light, very fine brush edges, close rich wood pores. No writing, no letters, no emblems, no graphics in center, no scene outside the board, no cast shadow, no dramatic highlights or artificial distressed scratches.

</details>

<details>
<summary>Material generation prompt</summary>

Asset type: one square 2048x2048 PBR base-color material atlas for a realistic 3D card game, 4 columns by 4 rows of equal SQUARE texture swatches that meet edge to edge. Orthographic scan of the surfaces, flat diffuse neutral light, no cast shadows or bevel at cell boundaries. All sixteen cells completely filled. Row 1: dark walnut wood long fine horizontal grain; warm pale limewash wall plaster; aged cognac saddle leather tight fine grain; dark forest green billiard cloth with soft felt nap. Row 2: undyed ivory herringbone linen weave; charcoal wool cavalry twill; russet full-grain tooled leather with tiny embossed floral motifs; grey linen shirt fabric fine warp and weft. Row 3: weathered blue-indigo brocade small restrained repeating gold embroidery; realistic close-linked dark iron chainmail interlocking loops; dark dense brown grey wolf fur pelt, flowing straight down; dark burgundy and straw striped handwoven wool poncho in traditional southern Brazilian style with broad horizontal bands. Row 4: antique hammered bronze, neutral brushed steel, indigo patterned Brazilian sports jersey knit subtle diagonal blue panels with no lettering, brown and gold kilim woven geometric rug symmetrical repeated small diamonds. Physically plausible fine texture appearance, neutral even photographic scan lighting, absolutely no text, labels, frames, borders, gaps or diagram elements.

</details>

## Table audio

Card shuffles, slides and taps use edited samples from Kenney’s CC0 Casino Audio pack. The bid numbers and reactions were synthesized locally in Brazilian Portuguese and English with Kokoro-82M. Each language has three voices. The game ships the finished clips. [Kenney Casino Audio](https://kenney.nl/assets/casino-audio) · [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M)
