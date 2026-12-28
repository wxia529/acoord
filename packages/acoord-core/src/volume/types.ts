export type Vec3 = [number, number, number];

export interface VolumeChannel {
  name: string;
  unit: string;
  /** Samples in x-fastest order. */
  values: Float32Array;
}

export interface VolumeData {
  shape: Vec3;
  /** Cartesian coordinates and step vectors in angstroms. */
  origin: Vec3;
  steps: [Vec3, Vec3, Vec3];
  periodic: [boolean, boolean, boolean];
  atoms: { element: string; position: Vec3 }[];
  channels: VolumeChannel[];
  format: string;
}
