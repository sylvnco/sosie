import { Studio } from "@/components/Studio";
import { NO_PRESET } from "@/lib/demo";
import { MOCK } from "@/lib/mock-flag";
import { loadPhotoPreset, loadPreset } from "@/lib/preset-server";

/**
 * The studio, empty until you add photos. The demo preset is read from disk here, never
 * bundled: the app builds without it. A full preset (demo/preset/run.json, from
 * `pnpm demo:make --yes`) is replayed; with its photos only (demo/preset/photos.json) the
 * fictional twin is checked and shot for real. The read is synchronous, so a production
 * build takes the preset as it was at build time.
 */
export default function Home() {
  const preset = loadPreset();
  const photos = preset.ok ? null : loadPhotoPreset();
  return (
    <Studio
      mock={MOCK}
      preset={preset.ok ? preset.run : null}
      photoPreset={photos?.ok ? photos.photos : null}
      presetReason={preset.ok || !photos || photos.ok ? null : photos.reason === NO_PRESET ? preset.reason : photos.reason}
    />
  );
}
