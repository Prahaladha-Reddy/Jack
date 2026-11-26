# Jack research notes

## Image galleries with mixed sizes (26 Nov 2026)
- Reserve each image box from server-sent width/height before load; masonry fails this most (techinterview.org Pinterest-grid write-up).
- Column-based masonry: equal-width columns, each item into the shortest column; mixed aspect ratios pack without gaps
  (Masonry README in @swipebox/morphe 177.1.0; expo-masonry-layout).
- Placeholder in the reserved box, fade in on load (Mux blog "blurry image placeholders on the web", 2024).
- Used in Jack: find_images -> filter -> vLLM-SR decision model judges each thumbnail -> masonry with aspect-ratio boxes.
