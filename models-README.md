# 3D vehicle models

FleetStudio shows 3D only for vehicles with a real model. None are bundled and a generic car is never substituted.

Add a model (any one of):
1. Put a `.glb` next to the vehicle's PNGs in the Drive library; the next sync pulls it.
2. Admin -> Vehicles & templates -> Upload .glb.
3. Advanced: externally hosted file, registered in `models-registry.json`:
   { "my-vehicle": { "glb": "https://example.com/my-vehicle.glb", "materials": { "left-1": "BodyLeftMaterial" } } }
   then set the vehicle's "3D model key" to `my-vehicle` in Admin.

Files pulled or uploaded live in `data/models/<vehicle-slug>.glb` with an optional `<vehicle-slug>.json` containing `{ "materials": { "<section key>": "<material name>" } }`.
Without a map, material names are matched to sections automatically (Left/Right/Front/Back/Top/Roof/Hood or the section name).
