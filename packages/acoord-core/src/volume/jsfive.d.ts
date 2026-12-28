declare module 'jsfive' {
  export class File extends Group {
    constructor(data: ArrayBuffer, filename?: string);
  }
  export class Group {
    readonly keys: string[];
    get(path: string): Dataset | Group;
  }
  export class Dataset {
    readonly shape: number[];
    readonly dtype: string;
    readonly value: number[];
    readonly attrs: Record<string, unknown>;
  }
}
