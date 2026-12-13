import { createCanvas, loadImage, Path2D } from "@napi-rs/canvas";

const size = 192;
const maxRelativeAlphaError = 0.03;
const context = createCanvas(size, size).getContext("2d");

export async function verifyIcon(name: string, source: string, path: string, rotate: number) {
  const monochrome = source
    .replaceAll(/ opacity="[^"]+"/g, "")
    .replaceAll("currentColor", "black")
    .replace(/<svg[^>]*>/, (tag) =>
      tag
        .replaceAll(/ (width|height)="[^"]*"/g, "")
        .replace("<svg", `<svg width="${size}" height="${size}"`),
    );
  const image = await loadImage(Buffer.from(monochrome));
  context.resetTransform();
  context.clearRect(0, 0, size, size);
  context.translate(size / 2, size / 2);
  context.rotate((rotate * Math.PI) / 180);
  context.drawImage(image, -size / 2, -size / 2);
  const expected = context.getImageData(0, 0, size, size).data;

  context.resetTransform();
  context.clearRect(0, 0, size, size);
  context.scale(size / 24, size / 24);
  // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- Canvas draws a path here.
  context.fill(new Path2D(path));
  const actual = context.getImageData(0, 0, size, size).data;

  let difference = 0;
  let coverage = 0;
  for (let i = 3; i < expected.length; i += 4) {
    difference += Math.abs(expected[i]! - actual[i]!);
    coverage += expected[i]!;
  }
  if (!coverage || difference > coverage * maxRelativeAlphaError) {
    throw new Error(
      `${name} does not match its source SVG (alpha error ${((100 * difference) / coverage).toFixed(2)}%)`,
    );
  }
}
