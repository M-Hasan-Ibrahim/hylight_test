
"use client";

import { useEffect, useRef, useState } from "react";
import {
  Map as MapLibreMap,
  NavigationControl,
  Popup,
  type GeoJSONSource,
} from "maplibre-gl";
import { createClient } from "@/lib/supabase/client";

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

export default function PhotoMap() {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);

  const [loading, setLoading] = useState(true);
  const [photoCount, setPhotoCount] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const supabase = createClient();
    let disposed = false;
    let initialFitDone = false;
    let latestRequest = 0;

    const map = new MapLibreMap({
      container: containerRef.current,
      style: "https://tiles.openfreemap.org/styles/liberty",
      center: [6.77, 48.873],
      zoom: 11,
    });

    mapRef.current = map;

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

      // Open the photograph when an individual marker is clicked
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

        // Build popup safely using DOM elements
        const content = document.createElement("div");

        const title = document.createElement("p");
        title.textContent = properties.storage_path.split("/").pop() ?? "Photo";
        title.style.fontWeight = "600";
        title.style.marginBottom = "8px";

        const image = document.createElement("img");
        image.src = data.signedUrl;
        image.alt = "Uploaded aerial photograph";
        image.style.width = "240px";
        image.style.maxHeight = "180px";
        image.style.objectFit = "cover";
        image.style.borderRadius = "8px";

        content.append(title, image);

        if (properties.ai_description) {
          const description = document.createElement("p");
          description.textContent = properties.ai_description;
          description.style.marginTop = "8px";
          content.append(description);
        }

        new Popup({
          offset: 15,
          maxWidth: "280px",
        })
          .setLngLat(coordinates)
          .setDOMContent(content)
          .addTo(map);
      });

      // Load photos inside the visible map boundaries. The first load covers
      // the whole world so the map can frame all photographs, wherever they are.
      async function loadPhotos() {
        const requestId = ++latestRequest;
        const bounds = initialFitDone ? toQueryBounds(map) : WORLD;

        const { data, error: queryError } = await supabase
          .rpc("get_photos_in_bounds", {
            p_west: bounds.west,
            p_south: bounds.south,
            p_east: bounds.east,
            p_north: bounds.north,
            p_limit: 500,
          });

        // Ignore stale responses from earlier, slower requests.
        if (disposed || requestId !== latestRequest) return;

        if (queryError) {
          setError(queryError.message);
          setLoading(false);
          return;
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

        setPhotoCount(photos.length);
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

      void loadPhotos();
    });

    return () => {
      disposed = true;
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
          {photoCount} photos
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

      <div
        ref={containerRef}
        className="h-[550px] w-full"
      />
    </section>
  );
}
