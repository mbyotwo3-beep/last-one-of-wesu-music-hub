import { describe, it, expect, beforeEach } from "vitest";
import { usePlayer, isTrackLoading } from "@/stores/player";
import { readFileSync } from "node:fs";

const track = { id: "song-1", title: "T", artistName: "A" };
describe("clicked song shows loading instantly", () => {
  beforeEach(() => usePlayer.setState({ track: null, queue: [], playing: false, loadingTrackId: null, error: null }));
  it("setTrack marks exactly that song loading, synchronously", () => {
    usePlayer.getState().setTrack(track);
    const s = usePlayer.getState();
    expect(s.loadingTrackId).toBe("song-1");
    expect(isTrackLoading(s, "song-1")).toBe(true);
    expect(isTrackLoading(s, "other")).toBe(false);
  });
  it("setQueue marks the start song loading", () => {
    usePlayer.getState().setQueue([track, { ...track, id: "song-2" }], 1);
    expect(usePlayer.getState().loadingTrackId).toBe("song-2");
  });
  it("pause and error clear loading; resume re-marks", () => {
    usePlayer.getState().setTrack(track);
    usePlayer.getState().togglePlay();
    expect(usePlayer.getState().loadingTrackId).toBeNull();
    usePlayer.getState().togglePlay();
    expect(usePlayer.getState().loadingTrackId).toBe("song-1");
    usePlayer.getState().setError("x");
    expect(usePlayer.getState().loadingTrackId).toBeNull();
    expect(isTrackLoading(usePlayer.getState(), "song-1")).toBe(false);
  });
  it("engine clearing loadingTrackId ends the state", () => {
    usePlayer.getState().setTrack(track);
    usePlayer.getState().setLoadingTrack(null);
    expect(isTrackLoading(usePlayer.getState(), "song-1")).toBe(false);
  });
  it("rows and players render spinner + Loading… (source contract)", () => {
    for (const f of ["src/components/TrackRow.tsx","src/components/mobile/shared/SongRow.tsx","src/components/discover/TrackCard.tsx","src/components/AlbumCard.tsx","src/components/HeroSlider.tsx","src/components/mobile/MiniPlayer.tsx","src/components/PlayerBar.tsx"]) {
      const src = readFileSync(f, "utf8");
      expect(src, f).toContain("Loading");
      expect(src, f).toMatch(/TrackLoading|Loader2/);
      expect(src, f).toContain("aria-busy");
    }
    // Player spinner must precede Pause (playing=true during load hid it)
    const bar = readFileSync("src/components/PlayerBar.tsx", "utf8");
    expect(bar.indexOf("loading && playing")).toBeLessThan(bar.indexOf("<Pause"));
    expect(bar).toContain('"waiting"');
  });
});
