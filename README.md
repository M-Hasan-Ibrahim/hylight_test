# HyLight Test – GeoMap

## 1. Overview

GeoMap is a web application where authenticated users can upload geotagged photographs, visualize them on an interactive map, view AI-generated image descriptions and leave comments.

The application extracts GPS coordinates from image metadata and uses AI to describe the content of uploaded photographs.

## 2. Technology Stack

| Component            | Technology                      |
| -------------------- | ------------------------------- |
| Frontend             | Next.js, React, TypeScript      |
| Backend              | Next.js API Route Handlers      |
| Database             | PostgreSQL + PostGIS (Supabase) |
| Authentication       | Supabase Auth                   |
| Image Storage        | Supabase Storage                |
| Map                  | MapLibre GL JS                  |
| Map Data             | OpenStreetMap / OpenFreeMap     |
| GPS Extraction       | Exifr                           |
| AI                   | DeepSeek API (`deepseek-flash`) |
| Deployment           | Vercel + Supabase               |
| Version Control & CI | Git, GitHub, GitHub Actions     |

This stack provides an integrated solution with minimal infrastructure overhead while remaining extensible.

## 3. Architecture

- **Frontend:** Handles authentication, image uploads, the interactive map, photo previews and comments.
- **Backend:** Next.js API routes handle business logic, validation and communication with external services.
- **Supabase Auth:** Manages user registration, login and sessions.
- **PostgreSQL + PostGIS:** Stores photograph metadata, geographical coordinates and comments.
- **Supabase Storage:** Stores original uploaded images.
- **DeepSeek API:** Generates image descriptions through authenticated server-side requests.

### Database

Two main tables are used:

**Photos:** `id`, `user_id`, `storage_path`, `latitude`, `longitude`, `ai_description`, `ai_status`, `created_at`.

**Comments:** `id`, `photo_id`, `user_id`, `content`, `created_at`.

A foreign key connects comments to their associated photographs. PostGIS geographical points and a GiST spatial index support efficient location-based queries.

Row Level Security (RLS) policies enforce data access permissions and ownership.

## 4. Image Upload and Data Flow

1. The user logs in and selects one or more JPG photographs.
2. Exifr extracts GPS coordinates from their EXIF metadata.
3. Images without GPS coordinates are rejected.
4. The original images are uploaded to Supabase Storage.
5. Their storage paths, owners and geographical coordinates are saved in PostgreSQL.
6. The backend sends the photographs to DeepSeek for AI analysis.
7. Generated descriptions are saved in the `ai_description` column, with their processing status tracked through `ai_status`.
8. The frontend retrieves photographs matching the visible map boundaries and displays their markers.
9. Selecting a marker opens a photograph preview, where users can access its description and comments.

AI processing is independent of the upload process: an AI failure does not invalidate a successfully uploaded photograph. Existing photographs can also have their descriptions generated or retried.

## 5. Image Storage and Map Performance

Images are stored in Supabase Storage rather than directly in PostgreSQL. The database contains image references and metadata.

The application uses several techniques to support larger datasets:

- **Spatial indexing:** PostGIS GiST indexes accelerate geographical queries.
- **Bounding-box filtering:** Retrieves photographs within the visible map area.
- **Clustering:** Groups nearby markers when zoomed out.
- **Query limits:** Limits the number of photographs returned by individual map queries.
- **On-demand previews:** Images are loaded when users interact with photograph markers.

For larger datasets, additional optimizations such as vector tiles, pagination, caching and background AI processing can be introduced.

## 6. Deployment

The application is developed locally using Next.js and connects to Supabase services.

The production application is deployed on Vercel, while Supabase hosts the database, authentication and image storage.

GitHub manages source control and integrates with GitHub Actions for automated linting, TypeScript checking and production build verification.

API keys and other secrets are stored as environment variables and configured securely through Vercel deployment settings.
