import { readdir, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptEncoder } from 'meshoptimizer';

await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const directory = new URL('../dist/cast/', import.meta.url);
let original = 0, packed = 0;
for (const name of await readdir(directory)) {
  if (!name.endsWith('.glb')) continue;
  const path = fileURLToPath(new URL(name, directory));
  original += (await stat(path)).size;
  const model = await io.read(path);
  // Encode the existing attributes, skin weights and indices at their authored precision.
  model.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  await io.write(path, model);
  packed += (await stat(path)).size;
}
console.log(`Character models: ${(original / 1048576).toFixed(1)} → ${(packed / 1048576).toFixed(1)} MiB`);
