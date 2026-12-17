/** Opt-in browser geolocation capture for rich operational activity logs. */

const GEO_KEY = "vipl_browser_geo";

export type GeoSnapshot = {
  lat: number;
  lon: number;
  accuracy?: number;
  capturedAt: number;
};

export function getStoredGeo(): GeoSnapshot | null {
  try {
    const raw = sessionStorage.getItem(GEO_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GeoSnapshot>;
    if (typeof parsed.lat === "number" && typeof parsed.lon === "number") {
      return {
        lat: parsed.lat,
        lon: parsed.lon,
        accuracy: typeof parsed.accuracy === "number" ? parsed.accuracy : undefined,
        capturedAt: typeof parsed.capturedAt === "number" ? parsed.capturedAt : Date.now(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function clearStoredGeo(): void {
  try {
    sessionStorage.removeItem(GEO_KEY);
  } catch {
    // ignore storage limits
  }
}

export function requestBrowserGeo(): Promise<GeoSnapshot> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) {
      reject(new Error("This browser does not support GPS location."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const snap: GeoSnapshot = {
          lat: Number(pos.coords.latitude.toFixed(5)),
          lon: Number(pos.coords.longitude.toFixed(5)),
          accuracy: Math.round(pos.coords.accuracy),
          capturedAt: Date.now(),
        };
        try {
          sessionStorage.setItem(GEO_KEY, JSON.stringify(snap));
        } catch {
          // ignore
        }
        resolve(snap);
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          reject(new Error("Location permission was denied in your browser."));
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          reject(new Error("GPS position is currently unavailable."));
        } else {
          reject(new Error("Timed out waiting for location fix."));
        }
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 },
    );
  });
}

export async function refreshGeoIfGranted(): Promise<void> {
  try {
    if (!("permissions" in navigator) || !navigator.permissions.query) return;
    const status = await navigator.permissions.query({ name: "geolocation" });
    if (status.state === "granted") {
      await requestBrowserGeo();
    }
  } catch {
    // silent
  }
}
