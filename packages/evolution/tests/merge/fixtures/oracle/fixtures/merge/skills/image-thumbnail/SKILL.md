---
name: image-thumbnail
description: Generate thumbnail images from uploaded photos for galleries.
whenToUse: Use when gallery thumbnails are missing after a photo upload.
metadata:
  hermes:
    tags: [Images, Thumbnails, Gallery]
---

# Image Thumbnail

Generate small thumbnail images from uploaded photos for gallery grids.

## Workflow

1. Read the uploaded photo.
2. Resize it to the gallery thumbnail size while keeping the aspect ratio.
3. Compress the thumbnail to WebP and write the gallery manifest.

See references/thumbnail-sizes.md for sizes.
