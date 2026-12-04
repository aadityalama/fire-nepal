/**
 * Profile avatar optimization guards + server validation.
 * Run: node --test scripts/profile-avatar-optimize.test.mjs
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const constantsSrc = readFileSync(join(root, "src/lib/profile-avatar.ts"), "utf8");
const clientOptSrc = readFileSync(join(root, "src/lib/profile-avatar-optimize-client.ts"), "utf8");
const serverOptSrc = readFileSync(join(root, "src/lib/profile-avatar-optimize-server.ts"), "utf8");
const zoneSrc = readFileSync(join(root, "src/components/product/auth/AvatarUploadZone.tsx"), "utf8");
const apiSrc = readFileSync(join(root, "app/api/profile/avatar/route.ts"), "utf8");
const legacySignupSrc = readFileSync(join(root, "app/api/auth/signup/route.ts"), "utf8");
const pendingSrc = readFileSync(join(root, "src/lib/pending-signup-avatar.ts"), "utf8");
const authCtxSrc = readFileSync(join(root, "src/contexts/ProductAuthContext.tsx"), "utf8");

describe("avatar optimize source guards", () => {
  it("defines 512 edge + 50–150KB target + 200KB hard max + WebP output", () => {
    assert.match(constantsSrc, /PROFILE_AVATAR_MAX_EDGE_PX = 512/);
    assert.match(constantsSrc, /PROFILE_AVATAR_TARGET_MIN_BYTES = 50 \* 1024/);
    assert.match(constantsSrc, /PROFILE_AVATAR_TARGET_MAX_BYTES = 150 \* 1024/);
    assert.match(constantsSrc, /PROFILE_AVATAR_OPTIMIZED_MAX_BYTES = 200 \* 1024/);
    assert.match(constantsSrc, /PROFILE_AVATAR_OUTPUT_MIME = "image\/webp"/);
    assert.match(constantsSrc, /PROFILE_AVATAR_MAX_BYTES = 5 \* 1024 \* 1024/);
  });

  it("AvatarUploadZone optimizes before onChange", () => {
    assert.match(zoneSrc, /optimizeProfileAvatarFile/);
    assert.match(zoneSrc, /Optimizing photo/);
    assert.doesNotMatch(zoneSrc, /reader\.readAsDataURL\(file\)/);
  });

  it("API route validates with server optimizer and stores webp", () => {
    assert.match(apiSrc, /validateAndOptimizeProfileAvatarUpload/);
    assert.match(apiSrc, /profileAvatarObjectPath\(user\.id, "webp"\)/);
  });

  it("client honors orientation + transparency canvas path", () => {
    assert.match(clientOptSrc, /imageOrientation:\s*"from-image"/);
    assert.match(clientOptSrc, /alpha:\s*true/);
    assert.match(clientOptSrc, /PROFILE_AVATAR_OUTPUT_MIME/);
  });

  it("server uses sharp rotate + limitInputPixels + webp", () => {
    assert.match(serverOptSrc, /limitInputPixels/);
    assert.match(serverOptSrc, /\.rotate\(\)/);
    assert.match(serverOptSrc, /\.webp\(/);
    assert.match(serverOptSrc, /sniffAllowedImage/);
  });

  it("legacy signup cannot put Base64 avatars into cookies in production/Supabase", () => {
    assert.match(legacySignupSrc, /isDataImageUrl/);
    assert.match(legacySignupSrc, /isSupabaseConfigured/);
    assert.match(legacySignupSrc, /cannot be stored in the legacy signup cookie/);
    assert.match(legacySignupSrc, /MAX_AVATAR_HTTPS_CHARS/);
  });

  it("pending signup avatar reports quota errors without blocking auth", () => {
    assert.match(pendingSrc, /error: "quota"/);
    assert.match(authCtxSrc, /pending signup avatar not stored/);
    assert.match(authCtxSrc, /data:\s*\{\s*name:/);
  });
});

describe("server validateAndOptimizeProfileAvatarUpload", () => {
  it("accepts transparent PNG and emits WebP ≤200KB fit in 512", async () => {
    const { validateAndOptimizeProfileAvatarUpload } = await import(
      "../src/lib/profile-avatar-optimize-server.ts"
    );

    const png = await sharp({
      create: {
        width: 1200,
        height: 800,
        channels: 4,
        background: { r: 16, g: 185, b: 129, alpha: 0.5 },
      },
    })
      .png()
      .toBuffer();

    assert.ok(png.length > 1000);
    const result = await validateAndOptimizeProfileAvatarUpload(png, "image/png");
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.avatar.contentType, "image/webp");
    assert.ok(result.avatar.size <= 200 * 1024);
    assert.ok(result.avatar.width <= 512);
    assert.ok(result.avatar.height <= 512);
    // Aspect ~3:2 preserved roughly
    assert.ok(Math.abs(result.avatar.width / result.avatar.height - 1.5) < 0.15);
  });

  it("rejects malformed bytes", async () => {
    const { validateAndOptimizeProfileAvatarUpload } = await import(
      "../src/lib/profile-avatar-optimize-server.ts"
    );
    const result = await validateAndOptimizeProfileAvatarUpload(Buffer.from("not-an-image"), "image/jpeg");
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.status, 400);
  });

  it("rejects MIME spoofing (text labeled as jpeg)", async () => {
    const { validateAndOptimizeProfileAvatarUpload } = await import(
      "../src/lib/profile-avatar-optimize-server.ts"
    );
    const result = await validateAndOptimizeProfileAvatarUpload(
      Buffer.from("hello world this is not jpeg"),
      "image/jpeg",
    );
    assert.equal(result.ok, false);
  });

  it("compresses a large JPEG under 200KB", async () => {
    const { validateAndOptimizeProfileAvatarUpload } = await import(
      "../src/lib/profile-avatar-optimize-server.ts"
    );
    // Noisy pattern to avoid tiny solid-color WebP.
    const jpeg = await sharp({
      create: {
        width: 2000,
        height: 2000,
        channels: 3,
        background: { r: 40, g: 40, b: 40 },
      },
    })
      .composite([
        {
          input: Buffer.from(
            `<svg xmlns="http://www.w3.org/2000/svg" width="2000" height="2000">
              ${Array.from({ length: 80 }, (_, i) => {
                const x = (i * 97) % 2000;
                const y = (i * 53) % 2000;
                return `<rect x="${x}" y="${y}" width="40" height="40" fill="rgb(${(i * 17) % 255},${(i * 31) % 255},${(i * 13) % 255})"/>`;
              }).join("")}
            </svg>`,
          ),
          top: 0,
          left: 0,
        },
      ])
      .jpeg({ quality: 92 })
      .toBuffer();

    assert.ok(jpeg.length > 50_000);
    const result = await validateAndOptimizeProfileAvatarUpload(jpeg, "image/jpeg");
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.ok(result.avatar.size <= 200 * 1024);
    assert.ok(result.avatar.width <= 512);
    assert.ok(result.avatar.height <= 512);
  });
});
