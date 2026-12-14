# HyLight Test

## 1. Overview

GeoMap is a web application where authenticated users can upload geotagged pictures, visualize them on an interactive map, view image descriptions and leave comments.

The application also integrates OpenAI to automatically generate descriptions of uploaded pictures.

## 2. Technology Stack

| Component       | Technology                      |
| --------------- | ------------------------------- |
| Frontend        | Next.js, React, TypeScript      |
| Backend         | Next.js API Route Handlers      |
| Database        | PostgreSQL + PostGIS (Supabase) |
| Authentication  | Supabase Auth                   |
| Image Storage   | Supabase Storage                |
| Map             | MapLibre GL JS                  |
| Map Data        | OpenStreetMap                   |
| GPS Extraction  | Exifr                           |
| AI              | OpenAI API                      |
| Deployment      | Vercel + Supabase               |
| Version Control | Git + GitHub                    |

This stack provides an integrated solution with minimal infrastructure overhead while remaining extensible.

## 3. Architecture

- **Frontend:** Handles authentication interfaces, image uploads, the interactive map and comments.
- **Backend:** Next.js API routes handle business logic, validation and communication with external services.
- **Supabase Auth:** Manages user registration, login and sessions.
- **PostgreSQL + PostGIS:** Stores users' pictures, geographical coordinates and comments.
- **Supabase Storage:** Stores original images and thumbnails.
- **OpenAI API:** Generates image descriptions through server-side requests.

### Database

Two main tables will be used:

**Photos:** `id`, `user_id`, `storage_path`, `latitude`, `longitude`, `ai_description`, `created_at`.

**Comments:** `id`, `photo_id`, `user_id`, `content`, `created_at`.

A foreign key connects comments to their associated pictures. PostGIS geographical points and a GiST spatial index support efficient location-based queries.

Row Level Security (RLS) policies enforce data access permissions and ownership.

## 4. Image Upload and Data Flow

1. The user logins and selects a picture.
2. Exifr extracts GPS coordinates from its EXIF metadata.
3. If GPS information is missing, the user can manually select a location on the map.
4. The image is validated and uploaded to Supabase Storage.
5. Its storage path, owner and geographical coordinates are saved in PostgreSQL.
6. The backend sends the image to OpenAI to generate a description, which is saved in the database.
7. The frontend retrieves pictures matching the visible map boundaries and displays their markers.
8. Selecting a marker opens the picture, its description and associated comments.

AI processing will be independent of the upload process so that failures or delays do not prevent successful uploads.

## 5. Image Storage and Map Performance

Images will be stored in Supabase Storage rather than directly in PostgreSQL. The database will contain only image references and metadata.

Original images will be retained for full-resolution viewing, while optimized thumbnails will be used for map previews. Private storage and signed URLs will control access.

To support datasets of 10,000+ pictures:

- **Spatial indexing:** PostGIS GiST indexes accelerate geographical queries.
- **Bounding-box filtering:** Retrieve only pictures within the visible map area.
- **Clustering:** Group nearby markers when zoomed out.
- **Pagination:** Avoid loading the entire dataset at once.
- **Lazy loading:** Load image previews only when needed.

For larger datasets, vector tiles, caching and background processing can be introduced.

## 6. Deployment

Development will run locally using Next.js and a Supabase development project.

The production application will be deployed on Vercel, with Supabase hosting the database, authentication and storage in a European region where available.

GitHub will manage source control and can be integrated with automated linting, type checking and build verification through GitHub Actions.

Secrets and API keys will be configured through environment variables and deployment settings.

## 7. Conclusion

The proposed architecture prioritizes simplicity, security and maintainability. Next.js and Supabase reduce infrastructure complexity, while PostgreSQL and PostGIS provide efficient geographical data management.

The modular design allows the application to evolve as the dataset and requirements grow without introducing unnecessary complexity at the initial stage.
