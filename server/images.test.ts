import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sniffImage } from './images.ts';

function png(w: number, h: number) {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'latin1');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
}

test('reads real formats and sizes from the bytes', () => {
  assert.deepEqual(sniffImage(png(320, 320)), { ext: 'png', w: 320, h: 320 });
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0, 0, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x40, 0x01, 0x40, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(sniffImage(jpg), { ext: 'jpg', w: 320, h: 320 });
  const webp = Buffer.alloc(30);
  webp.write('RIFF', 0, 'latin1');
  webp.write('WEBP', 8, 'latin1');
  webp.write('VP8X', 12, 'latin1');
  webp.writeUIntLE(319, 24, 3);
  webp.writeUIntLE(319, 27, 3);
  assert.deepEqual(sniffImage(webp), { ext: 'webp', w: 320, h: 320 });
});

test('refuses SVG, HTML and junk dressed up as pictures', () => {
  assert.equal(sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>')), null);
  assert.equal(sniffImage(Buffer.from('<html><script>alert(1)</script></html>          ')), null);
  assert.equal(sniffImage(Buffer.from('GIF89a' + 'x'.repeat(30))), null);
  assert.equal(sniffImage(Buffer.alloc(4)), null);
});
