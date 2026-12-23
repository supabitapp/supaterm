// The exact Node every CLI single-executable embeds: exact because cross-target
// builds download it from nodejs.org/dist, where only exact versions exist.
// Development and CI use the mise Node; the desktop backend uses Electron's.
export const SEA_NODE_VERSION = "26.15.1";
