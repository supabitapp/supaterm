# Bakes Apple's MacBook Pro AR model into the mesh and shading map behind the marketing site's
# SidePulse scene. Run with usd-core 26.11, numpy 2.5.5 and pillow 13.0.0:
# uv run --python 3.12 --with usd-core==26.11 --with numpy==2.5.5 --with pillow==13.0.0 \
#   scripts/bake-marketing-macbook.py <source.usdz>
# The source and what the bake changes are recorded in apps/marketing/src/assets/models/sources.json.
import gzip
import hashlib
import io
import json
import struct
import sys
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image
from pxr import Usd, UsdGeom, UsdShade

OUT = Path(__file__).resolve().parents[1] / "apps/marketing/src/assets/models"
source = Path(sys.argv[1])
manifest = json.loads((OUT / "sources.json").read_text())
model = manifest["models"][0]
if hashlib.sha256(source.read_bytes()).hexdigest() != model["sourceSha256"]:
    raise ValueError("Source checksum differs from the recorded Apple asset")

# The asset is in centimetres, y up, with the hinge toward -z and the right side toward +x.
# The SD card slot's opening in the plane of the right side wall, measured from the asset's
# vertices. Its lower lip is chamfered, so the opening is taller just inside.
SLOT_Z = (-5.319, -2.638)
SLOT_Y = (-0.129, 0.104)
# What the scene shows, in its own millimetres (see `to_scene`): along the edge, and into the laptop.
KEEP_ALONG = tuple(model["keep"]["along"])
KEEP_ACROSS = tuple(model["keep"]["across"])
TILE = 1024
TILE_MARGIN = 8
NO_UV = 65535

stage = Usd.Stage.Open(str(source))
variants = stage.GetDefaultPrim().GetVariantSets()
for name, choice in model["variants"].items():
    variants.GetVariantSet(name).SetVariantSelection(choice)
archive = zipfile.ZipFile(source)
images = {Path(name).name: name for name in archive.namelist()}


def image(name):
    return Image.open(io.BytesIO(archive.read(images[name])))


def texture_of(surface, name):
    """The image file and UV set that feed a preview-surface input, or None for a constant."""
    inp = surface.GetInput(name)
    if not inp or not inp.HasConnectedSource():
        return None
    shader = UsdShade.Shader(inp.GetConnectedSource()[0].GetPrim())
    if shader.GetIdAttr().Get() != "UsdUVTexture":
        return None
    varname = "st"
    node = shader.GetInput("st")
    while node and node.HasConnectedSource():
        upstream = UsdShade.Shader(node.GetConnectedSource()[0].GetPrim())
        if upstream.GetIdAttr().Get() == "UsdPrimvarReader_float2":
            attrs = UsdShade.Utils.GetValueProducingAttributes(upstream.GetInput("varname"))
            varname = str(attrs[0].Get()) if attrs else varname
            break
        if upstream.GetIdAttr().Get() == "UsdTransform2d":
            raise ValueError(f"{name} texture is transformed, which this bake does not apply")
        node = upstream.GetInput("in")
    return Path(shader.GetInput("file").Get().path).name, varname


def constant(surface, name, default):
    """A preview-surface input's value. A textured input becomes the texture's mean."""
    texture = texture_of(surface, name)
    if texture:
        return float(np.asarray(image(texture[0]).convert("L")).mean() / 255)
    inp = surface.GetInput(name)
    value = inp.Get() if inp else None
    return default if value is None else value


def flattened(mesh, prim, name, indices):
    """A primvar, or the mesh's own normals, as one value per face corner."""
    primvar = UsdGeom.PrimvarsAPI(prim).GetPrimvar(name)
    if primvar and primvar.HasValue():
        values, interpolation = primvar.ComputeFlattened(), primvar.GetInterpolation()
    elif name == "normals" and mesh.GetNormalsAttr().Get():
        values, interpolation = mesh.GetNormalsAttr().Get(), mesh.GetNormalsInterpolation()
    else:
        return None
    values = np.asarray(values, dtype=np.float64)
    return values if interpolation == UsdGeom.Tokens.faceVarying else values[indices]


def to_scene(points):
    """Millimetres: x along the right edge toward the hinge, y up from the desk, z out of the side wall."""
    x = -(points[:, 2] - sum(SLOT_Z) / 2)
    y = points[:, 1] - desk
    z = points[:, 0] - wall
    return np.stack([x, y, z], axis=1) * 10


def octahedral(normals):
    n = normals / np.abs(normals).sum(axis=1, keepdims=True)
    fold = n[:, 2] < 0
    sign = np.where(n[:, :2] >= 0, 1.0, -1.0)
    folded = (1 - np.abs(n[:, 1::-1])) * sign
    return np.round(np.where(fold[:, None], folded, n[:, :2]) * 32767).astype(np.int64)


materials = []
material_ids = {}
corners = []
meshes = []
for prim in stage.Traverse():
    if not prim.IsA(UsdGeom.Mesh) or UsdGeom.Imageable(prim).ComputeVisibility() == "invisible":
        continue
    mesh = UsdGeom.Mesh(prim)
    matrix = np.array(UsdGeom.Xformable(prim).ComputeLocalToWorldTransform(Usd.TimeCode.Default()))
    points = np.asarray(mesh.GetPointsAttr().Get(), dtype=np.float64) @ matrix[:3, :3] + matrix[3, :3]
    meshes.append((prim, mesh, matrix, points))

# The desk is under the lowest foot. The side wall is where the slot's rim sits: the vertices
# furthest right among those level with the slot and between its ends.
everything = np.concatenate([points for _, _, _, points in meshes])
desk = everything[:, 1].min()
beside_slot = everything[
    (everything[:, 2] > SLOT_Z[0] - 0.001)
    & (everything[:, 2] < SLOT_Z[1] + 0.001)
    & (everything[:, 1] > SLOT_Y[0] - 0.05)
    & (everything[:, 1] < SLOT_Y[1] + 0.001)
]
wall = beside_slot[:, 0].max()
rim = beside_slot[beside_slot[:, 0] > wall - 0.002]
for end in SLOT_Z:
    if np.abs(rim[:, 2] - end).min() > 0.002:
        raise ValueError("The SD card slot is not where this bake expects it")
if rim[:, 1].min() > SLOT_Y[0] + 0.002 or rim[:, 1].max() < SLOT_Y[1] - 0.002:
    raise ValueError("The SD card slot is not as tall as this bake expects")

for prim, mesh, matrix, points in meshes:
    material = UsdShade.MaterialBindingAPI(prim).ComputeBoundMaterial()[0]
    surface = material.ComputeSurfaceSource()[0]
    key = material.GetPrim().GetName()
    if key not in material_ids:
        opacity = texture_of(surface, "opacity")
        emissive = texture_of(surface, "emissiveColor")
        diffuse = texture_of(surface, "diffuseColor")
        color = constant(surface, "diffuseColor", (0.18, 0.18, 0.18))
        # A texture's mean is in sRGB, the constants are linear.
        color = color**2.2 if diffuse else color
        material_ids[key] = len(materials)
        materials.append(
            {
                "role": "grille" if opacity else "screen" if emissive else "solid",
                "color": [round(float(c), 5) for c in ([color] * 3 if diffuse else color)],
                "roughness": round(float(constant(surface, "roughness", 0.5)), 4),
                "metalness": round(float(constant(surface, "metallic", 0)), 4),
            }
        )
    role = materials[material_ids[key]]["role"]
    indices = np.asarray(mesh.GetFaceVertexIndicesAttr().Get())
    counts = np.asarray(mesh.GetFaceVertexCountsAttr().Get())
    starts = np.cumsum(counts) - counts
    triangles = np.concatenate(
        [
            np.stack([starts[counts == k], starts[counts == k] + i, starts[counts == k] + i + 1], axis=1)
            for k in np.unique(counts)
            for i in range(1, k - 1)
        ]
    ).reshape(-1)
    position = to_scene(points[indices][triangles])
    normals = flattened(mesh, prim, "normals", indices)
    if normals is None:
        # A mesh without normals is flat-shaded, facing the way its triangles wind.
        p = position.reshape(-1, 3, 3)
        normal = np.repeat(np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]), 3, axis=0)
    else:
        normal = normals[triangles] @ np.linalg.inv(matrix[:3, :3]).T
        normal = np.stack([-normal[:, 2], normal[:, 1], normal[:, 0]], axis=1)
    length = np.linalg.norm(normal, axis=1, keepdims=True)
    normal = np.where(length > 0, normal / np.where(length > 0, length, 1), [0.0, 1.0, 0.0])
    occlusion = texture_of(surface, "occlusion")
    grille = texture_of(surface, "opacity")
    uv = None
    if role == "grille":
        uv = flattened(mesh, prim, grille[1], indices)
    elif occlusion and image(occlusion[0]).size[0] > 16:
        # A few meshes lack the UV set their material reads. They go without occlusion.
        uv = flattened(mesh, prim, occlusion[1], indices)
    uv = None if uv is None else uv[triangles]
    corners.append(
        {
            "position": position,
            "normal": normal,
            "uv": uv,
            "texture": None if uv is None or role == "grille" else occlusion[0],
            "material": material_ids[key],
            "part": "decal-grille" if role == "grille" else "laptop",
        }
    )

slot_height = (sum(SLOT_Y) / 2 - desk) * 10
slot_size = ((SLOT_Z[1] - SLOT_Z[0]) * 10, (SLOT_Y[1] - SLOT_Y[0]) * 10)
# Keep the triangles whose middle is in view, and face each the way its normals point.
kept = []
for group in corners:
    p = group["position"].reshape(-1, 3, 3)
    middle = p.mean(axis=1)
    keep = (
        (middle[:, 0] >= KEEP_ALONG[0])
        & (middle[:, 0] <= KEEP_ALONG[1])
        & (middle[:, 2] >= KEEP_ACROSS[0])
        & (middle[:, 2] <= KEEP_ACROSS[1])
    )
    n = group["normal"].reshape(-1, 3, 3)
    # The camera looks down from the right, so it never sees what faces the desk, or what lies in
    # the SD card slot behind the SidePulse.
    faces_desk = n[:, :, 1].mean(axis=1) < -0.95
    in_slot = (
        (np.abs(middle[:, 0]) < slot_size[0] / 2 + 0.5)
        & (np.abs(middle[:, 1] - slot_height) < slot_size[1] / 2 + 0.8)
        & (middle[:, 2] < -0.4)
        & (middle[:, 2] > -22)
    )
    keep &= ~faces_desk & ~in_slot
    if not keep.any():
        continue
    face = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    flip = (face * n.sum(axis=1)).sum(axis=1) < 0
    order = np.where(flip[:, None], [0, 2, 1], [0, 1, 2])[keep]
    pick = (np.flatnonzero(keep)[:, None] * 3 + order).reshape(-1)
    kept.append({**group, "position": group["position"][pick], "normal": group["normal"][pick], "uv": None if group["uv"] is None else group["uv"][pick]})

# One tile of the shading map per occlusion texture, cropped to the part of it the kept triangles use.
textures = sorted({group["texture"] for group in kept if group["texture"]})
columns = 2 if len(textures) > 1 else 1
rows = -(-len(textures) // columns)
atlas = Image.new("L", (columns * TILE, rows * TILE), 255)
inner = TILE - 2 * TILE_MARGIN
for slot, name in enumerate(textures):
    groups = [group for group in kept if group["texture"] == name]
    uv = np.concatenate([group["uv"] for group in groups])
    if uv.min() < -0.001 or uv.max() > 1.001:
        raise ValueError(f"{name} is sampled outside its bounds")
    source_image = image(name).convert("L")
    width, height = source_image.size
    lo = np.floor(np.array([uv[:, 0].min() * width, (1 - uv[:, 1].max()) * height]) - 2).clip(0)
    hi = np.ceil(np.array([uv[:, 0].max() * width, (1 - uv[:, 1].min()) * height]) + 2).clip(max=[width, height])
    crop = source_image.crop((int(lo[0]), int(lo[1]), int(hi[0]), int(hi[1]))).resize((inner, inner), Image.LANCZOS)
    tile = np.pad(np.asarray(crop), TILE_MARGIN, mode="edge")
    origin = np.array([slot % columns, slot // columns]) * TILE
    atlas.paste(Image.fromarray(tile), tuple(int(v) for v in origin))
    for group in groups:
        pixel = np.stack([group["uv"][:, 0] * width, (1 - group["uv"][:, 1]) * height], axis=1)
        local = (pixel - lo) / (hi - lo) * inner + TILE_MARGIN
        group["uv"] = (origin + local) / np.array(atlas.size)

# The speaker grille tiles one small texture of holes, six to a side. The scene draws the holes
# itself, so the grille's texture coordinates become hole counts, scaled to fit their 16 bits.
grilles = [group for group in kept if group["part"] == "decal-grille"]
grille_cells = None
if grilles:
    origin = np.min([group["uv"].min(axis=0) for group in grilles], axis=0)
    grille_cells = float(max(((group["uv"] - origin) * 6).max() for group in grilles))
    for group in grilles:
        group["uv"] = (group["uv"] - origin) * 6 / grille_cells

rows_out = []
parts = []
start = 0
scale = max(np.abs(group["position"]).max() for group in kept) / 32767
for part in ("laptop", "decal-grille"):
    count = 0
    for group in kept:
        if group["part"] != part:
            continue
        n = len(group["position"])
        uv = np.full((n, 2), NO_UV, dtype=np.int64) if group["uv"] is None else np.round(group["uv"] * 65534).astype(np.int64)
        rows_out.append(
            np.concatenate(
                [
                    np.round(group["position"] / scale).astype(np.int64),
                    np.full((n, 1), group["material"], dtype=np.int64),
                    octahedral(group["normal"]),
                    uv,
                ],
                axis=1,
            )
        )
        count += n
    if count:
        parts.append({"name": part, "start": start, "count": count})
        start += count

rows_out = np.concatenate(rows_out)
unique, index = np.unique(rows_out, axis=0, return_inverse=True)
index = index.reshape(-1)
# Vertices go in the order the triangles first use them, and every stream stores the step from
# the value before it. Neighbors are alike, so the steps are small and the file compresses well.
first = np.unique(index, return_index=True)[1]
order = np.argsort(first)
rank = np.empty_like(order)
rank[order] = np.arange(len(order))
unique = unique[order]
index = rank[index]
wide = len(unique) > 65535


def steps(values, dtype):
    stream = values.astype(dtype)
    stream[1:] -= stream[:-1].copy()
    data = stream.tobytes()
    return data + b"\0" * (-len(data) % 4)


header = json.dumps(
    {
        "vertexCount": len(unique),
        "indexCount": len(index),
        "indexBytes": 4 if wide else 2,
        "positionScale": scale,
        "parts": parts,
        "materials": materials,
        "slot": {"y": round(slot_height, 3), "length": round(slot_size[0], 3), "height": round(slot_size[1], 3)},
        "grilleCells": grille_cells,
    },
    separators=(",", ":"),
).encode()
header += b" " * (-len(header) % 4)
materials_stream = unique[:, 3].astype("u1").tobytes()
data = b"".join(
    [
        struct.pack("<I", len(header)),
        header,
        *(steps(unique[:, column], "<i2") for column in (0, 1, 2, 4, 5)),
        *(steps(unique[:, column], "<u2") for column in (6, 7)),
        materials_stream + b"\0" * (-len(materials_stream) % 4),
        steps(index, "<u4" if wide else "<u2"),
    ]
)
# Hosts leave a file type they do not know uncompressed, so the mesh is stored gzipped.
(OUT / model["mesh"]).write_bytes(gzip.compress(data, compresslevel=9, mtime=0))
atlas.save(OUT / model["maps"], "WEBP", quality=82, method=6)
print(f"{len(unique)} vertices, {len(index) // 3} triangles, {(OUT / model['mesh']).stat().st_size} bytes mesh, {(OUT / model['maps']).stat().st_size} bytes maps {atlas.size}")
print("slot", json.loads(header)["slot"], "wall", round(wall, 4), "desk", round(desk, 4), "rim vertices", len(rim))
