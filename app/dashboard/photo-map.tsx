
"use client";

import { useEffect, useRef, useState } from "react";
import {
  Map as MapLibreMap,
  NavigationControl,
  Popup,
  setWorkerUrl,
  type GeoJSONSource,
} from "maplibre-gl";
import { createClient } from "@/lib/supabase/client";
import PhotoDetails from "./photo-details";
import { PHOTOS_UPLOADED_EVENT } from "./photo-uploader";

// MapLibre derives its worker URL from its own import.meta.url, which is not
// an http(s) URL inside a Turbopack bundle, so the worker fails to load.
// Point it at the worker file explicitly; this runs at module load, before
// any Map is created.
setWorkerUrl(
  new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).toString()
);

const isDev = process.env.NODE_ENV !== "production";

/** Readable message for Supabase/PostgREST errors (plain objects). */
function describeError(error: {
  message?: string;
  code?: string;
  details?: string | null;
  hint?: string | null;
}): string {
  const base = error.code
    ? `[${error.code}] ${error.message ?? "Request failed"}`
    : error.message ?? "Request failed";
  return [base, error.details, error.hint].filter(Boolean).join(" — ");
}

interface PhotoProperties {
  id: string;
  storage_path: string;
  ai_description: string | null;
}

/** A row returned by the get_photos_in_bounds RPC. */
interface PhotoRow {
  id: string;
  user_id: string;
  storage_path: string;
  latitude: number;
  longitude: number;
  ai_description: string | null;
  created_at: string;
}

interface Bounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

const WORLD: Bounds = { west: -180, south: -90, east: 180, north: 90 };

// get_photos_in_bounds builds a geography envelope. PostGIS rejects edges of
// 180° ("Antipodal edge detected") and wide geography boxes do not match the
// visible rectangle, so the RPC is only used for views narrower than this.
const MAX_RPC_SPAN_DEGREES = 90;

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max);

/**
 * MapLibre reports longitudes beyond ±180 when the view is wide or crosses
 * the antimeridian; PostGIS geography rejects those, so clamp to valid
 * coordinates and fall back to the whole world for very wide views.
 */
function toQueryBounds(map: MapLibreMap): Bounds {
  const b = map.getBounds();
  if (b.getEast() - b.getWest() >= 360) return WORLD;
  return {
    west: clamp(b.getWest(), -180, 180),
    south: clamp(b.getSouth(), -90, 90),
    east: clamp(b.getEast(), -180, 180),
    north: clamp(b.getNorth(), -90, 90),
  };
}

export default function PhotoMap({ userId }: { userId: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);

  const [loading, setLoading] = useState(true);
  // Total photos the user can access (exact DB count, not just the viewport).
  // null = unknown (request failed), so the badge never shows a false "0".
  const [photoCount, setPhotoCount] = useState<number | null>(null);
  const [countError, setCountError] = useState("");
  const [error, setError] = useState("");
  // Bumped on every Comment click so the panel scrolls to comments again.
  const [commentFocusKey, setCommentFocusKey] = useState(0);

  // Exact total count: on mount (dashboard open/refresh) and after uploads.
  // Not tied to map movement, so panning never re-queries it.
  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;

    async function refreshCount() {
      const { count, error: countQueryError } = await supabase
        .from("photos")
        .select("id", { count: "exact", head: true });

      if (cancelled) return;

      if (countQueryError || count === null) {
        console.error("Photo count query failed:", countQueryError);
        setPhotoCount(null);
        setCountError(
          `Could not count photos: ${
            countQueryError ? describeError(countQueryError) : "no count returned"
          }`
        );
        return;
      }

      setPhotoCount(count);
      setCountError("");
    }

    void refreshCount();
    window.addEventListener(PHOTOS_UPLOADED_EVENT, refreshCount);

    return () => {
      cancelled = true;
      window.removeEventListener(PHOTOS_UPLOADED_EVENT, refreshCount);
    };
  }, []);


  const [selectedPhoto, setSelectedPhoto] = useState<{
    id: string;
    storage_path: string;
    imageUrl: string;
    ai_description: string | null;
    latitude: number;
    longitude: number;
  } | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const supabase = createClient();
    let disposed = false;
    let initialFitDone = false;
    let latestRequest = 0;
    let activePopup: Popup | null = null;
    let reloadMarkers: (() => void) | null = null;

    let map: MapLibreMap;
    try {
      map = new MapLibreMap({
        container: containerRef.current,
        style: "https://tiles.openfreemap.org/styles/liberty",
        center: [6.77, 48.873],
        zoom: 11,
      });
    } catch (err) {
      // e.g. WebGL unavailable
      console.error("Map initialization failed:", err);
      // Reporting a failure of the external MapLibre/WebGL system; runs once.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setError(
        `Map could not be initialized: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
      setLoading(false);
      return;
    }

    mapRef.current = map;

    // Liberty's POI layers use each POI's class as its icon name; some
    // classes (e.g. "gate") have no sprite icon. Register a transparent 1x1
    // placeholder so those POIs keep their labels without warnings.
    map.on("styleimagemissing", (event) => {
      if (!map.hasImage(event.id)) {
        map.addImage(event.id, {
          width: 1,
          height: 1,
          data: new Uint8Array(4),
        });
      }
    });

    // Style, tile, source and worker errors
    map.on("error", (event) => {
      if (disposed) return;
      const message = event.error?.message ?? "Unknown map error";
      if (isDev) console.error("MapLibre error:", event.error ?? event);
      setError(`Map error: ${message}`);
      setLoading(false);
    });

    map.addControl(new NavigationControl(), "top-right");

    map.on("load", () => {
      if (disposed) return;

      map.addSource("photos", {
        type: "geojson",
        data: {
          type: "FeatureCollection",
          features: [],
        },
        cluster: true,
        clusterMaxZoom: 14,
        clusterRadius: 50,
      });

      // Cluster circles
      map.addLayer({
        id: "photo-clusters",
        type: "circle",
        source: "photos",
        filter: ["has", "point_count"],
        paint: {
          "circle-color": "#2563eb",
          "circle-radius": [
            "step",
            ["get", "point_count"],
            18,
            10,
            24,
            30,
            30,
          ],
          "circle-stroke-width": 2,
          "circle-stroke-color": "#ffffff",
        },
      });

      // Number inside each cluster
      map.addLayer({
        id: "photo-cluster-count",
        type: "symbol",
        source: "photos",
        filter: ["has", "point_count"],
        layout: {
          "text-field": "{point_count_abbreviated}",
          // Without text-font MapLibre requests its default
          // "Open Sans Regular,Arial Unicode MS Regular", which OpenFreeMap
          // does not serve (404). Liberty's own labels use Noto Sans.
          "text-font": ["Noto Sans Bold"],
          "text-size": 13,
        },
        paint: {
          "text-color": "#ffffff",
        },
      });

      // Individual photo markers
      map.addLayer({
        id: "photo-points",
        type: "circle",
        source: "photos",
        filter: ["!", ["has", "point_count"]],
        paint: {
          "circle-color": "#16a34a",
          "circle-radius": 9,
          "circle-stroke-width": 2,
          "circle-stroke-color": "#ffffff",
        },
      });

      // Zoom into a cluster when clicked
      map.on("click", "photo-clusters", (event) => {
        const features = map.queryRenderedFeatures(event.point, {
          layers: ["photo-clusters"],
        });

        if (!features.length) return;

        const feature = features[0];
        const clusterId = Number(feature.properties?.cluster_id);
        const coordinates = (
          feature.geometry as GeoJSON.Point
        ).coordinates as [number, number];

        const source = map.getSource("photos") as GeoJSONSource;

        source
          .getClusterExpansionZoom(clusterId)
          .then((zoom) => {
            if (disposed) return;
            map.easeTo({ center: coordinates, zoom });
          })
          .catch(() => {
            // Cluster vanished (e.g. data reloaded); nothing to zoom into.
          });
      });

      map.on("click", "photo-points", async (event) => {
        const feature = map.queryRenderedFeatures(event.point, {
          layers: ["photo-points"],
        })[0];

        if (!feature) return;

        const properties = feature.properties as PhotoProperties;

        const coordinates = (
          feature.geometry as GeoJSON.Point
        ).coordinates as [number, number];

        const { data, error: storageError } = await supabase.storage
          .from("photos")
          .createSignedUrl(properties.storage_path, 3600);

        if (disposed) return;

        if (storageError || !data?.signedUrl) {
          setError(storageError?.message ?? "Could not load photograph.");
          return;
        }

        const signedUrl = data.signedUrl;
        const fileName =
          properties.storage_path.split("/").pop() ?? "Photo";

        // Opens the existing details panel, scrolled to the comments.
        const openComments = () => {
          activePopup?.remove();
          setSelectedPhoto({
            id: properties.id,
            storage_path: properties.storage_path,
            imageUrl: signedUrl,
            ai_description: properties.ai_description,
            latitude: coordinates[1],
            longitude: coordinates[0],
          });
          setCommentFocusKey((key) => key + 1);
        };

        // Preview popup, built with DOM APIs (textContent, no innerHTML).
        const content = document.createElement("div");
        content.style.width = "240px";
        content.style.color = "#0f172a";

        const image = document.createElement("img");
        image.src = signedUrl;
        image.alt = fileName;
        image.style.width = "100%";
        image.style.height = "160px";
        image.style.objectFit = "cover";
        image.style.borderRadius = "6px";
        image.style.background = "#e2e8f0";

        const title = document.createElement("p");
        title.textContent = fileName;
        title.title = fileName;
        title.style.margin = "8px 0";
        title.style.fontSize = "13px";
        title.style.fontWeight = "600";
        title.style.overflow = "hidden";
        title.style.textOverflow = "ellipsis";
        title.style.whiteSpace = "nowrap";

        const actions = document.createElement("div");
        actions.style.display = "flex";
        actions.style.gap = "8px";

        const commentButton = document.createElement("button");
        commentButton.type = "button";
        commentButton.textContent = "Comment";
        commentButton.style.flex = "1";
        commentButton.style.padding = "6px 8px";
        commentButton.style.borderRadius = "6px";
        commentButton.style.fontSize = "13px";
        commentButton.style.fontWeight = "600";
        commentButton.style.cursor = "pointer";
        commentButton.style.border = "none";
        commentButton.style.background = "#2563eb";
        commentButton.style.color = "#ffffff";
        commentButton.addEventListener("click", openComments);

        actions.append(commentButton);
        content.append(image, title);

        if (properties.ai_description) {
          const description = document.createElement("p");
          description.textContent = properties.ai_description;
          description.style.margin = "0 0 8px";
          description.style.fontSize = "12px";
          description.style.lineHeight = "1.4";
          description.style.color = "#334155";
          description.style.maxHeight = "100px";
          description.style.overflowY = "auto";
          content.append(description);
        }

        content.append(actions);

        activePopup?.remove();
        activePopup = new Popup({ offset: 15, maxWidth: "280px" })
          .setLngLat(coordinates)
          .setDOMContent(content)
          .addTo(map);
      });


      // First load: read up to 500 photos directly (RLS still applies) so the
      // map can frame all of them. Later loads: PostGIS bounding-box RPC for
      // the visible area, unless the view is too wide for a geography box.
      async function loadPhotos() {
        const requestId = ++latestRequest;
        const bounds = initialFitDone ? toQueryBounds(map) : WORLD;
        const useRpc =
          initialFitDone &&
          bounds.east - bounds.west < MAX_RPC_SPAN_DEGREES &&
          bounds.north - bounds.south < MAX_RPC_SPAN_DEGREES;

        const { data, error: queryError } = useRpc
          ? await supabase.rpc("get_photos_in_bounds", {
              p_west: bounds.west,
              p_south: bounds.south,
              p_east: bounds.east,
              p_north: bounds.north,
              p_limit: 500,
            })
          : await supabase
              .from("photos")
              .select(
                "id, user_id, storage_path, latitude, longitude, ai_description, created_at"
              )
              .order("created_at", { ascending: false })
              .limit(500);

        // Ignore stale responses from earlier, slower requests.
        if (disposed || requestId !== latestRequest) return;

        if (queryError) {
          console.error(
            `Photo query failed (${useRpc ? "get_photos_in_bounds" : "photos table"}):`,
            queryError,
            useRpc ? bounds : ""
          );
          setError(`Could not load photos: ${describeError(queryError)}`);
          setLoading(false);
          return;
        }

        if (isDev) {
          console.debug(
            `Loaded ${(data ?? []).length} photos via ${useRpc ? "RPC" : "table"}`,
            bounds
          );
        }

        const photos = (data ?? []) as PhotoRow[];

        const features: GeoJSON.Feature<
          GeoJSON.Point,
          PhotoProperties
        >[] = photos.map((photo) => ({
          type: "Feature",
          geometry: {
            type: "Point",
            coordinates: [photo.longitude, photo.latitude],
          },
          properties: {
            id: photo.id,
            storage_path: photo.storage_path,
            ai_description: photo.ai_description,
          },
        }));

        const source = map.getSource("photos") as GeoJSONSource;

        source.setData({
          type: "FeatureCollection",
          features,
        });

        setError("");
        setLoading(false);

        // Automatically frame all photographs on the first load
        if (!initialFitDone) {
          initialFitDone = true;
          if (features.length === 0) return;

          const longitudes = photos.map((p) => p.longitude);
          const latitudes = photos.map((p) => p.latitude);

          map.fitBounds(
            [
              [
                Math.min(...longitudes),
                Math.min(...latitudes),
              ],
              [
                Math.max(...longitudes),
                Math.max(...latitudes),
              ],
            ],
            {
              padding: 80,
              maxZoom: 14,
              duration: 800,
            }
          );
        }
      }

      map.on("moveend", () => {
        void loadPhotos();
      });

      // Show newly uploaded photos without a page refresh.
      reloadMarkers = () => void loadPhotos();
      window.addEventListener(PHOTOS_UPLOADED_EVENT, reloadMarkers);

      void loadPhotos();
    });

    return () => {
      disposed = true;
      if (reloadMarkers) {
        window.removeEventListener(PHOTOS_UPLOADED_EVENT, reloadMarkers);
      }
      map.remove();
      mapRef.current = null;
    };
  }, []);

  return (
    <section className="mt-8 overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
      <div className="flex items-center justify-between p-5">
        <div>
          <h2 className="text-xl font-semibold text-white">
            Photo map
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            Explore uploaded photographs by location.
          </p>
        </div>

        <span className="rounded-full bg-blue-500/10 px-3 py-1 text-sm text-blue-400">
          {photoCount === null ? "—" : photoCount} photos
        </span>
      </div>

      {loading && (
        <p className="px-5 pb-3 text-sm text-slate-400">
          Loading photographs...
        </p>
      )}

      {error && (
        <p className="px-5 pb-3 text-sm text-red-400">
          {error}
        </p>
      )}

      {countError && (
        <p className="px-5 pb-3 text-sm text-red-400">
          {countError}
        </p>
      )}

      <div
        ref={containerRef}
        className="h-[550px] w-full"
      />


      {selectedPhoto && (
        <PhotoDetails
          photo={selectedPhoto}
          userId={userId}
          onClose={() => setSelectedPhoto(null)}
          focusKey={commentFocusKey}
        />
      )}

    </section>
  );
}
