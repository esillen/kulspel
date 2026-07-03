export type Vector2Like = {
  x: number;
  y: number;
};

export type Marker = {
  id: string;
  position: Vector2Like;
  radius: number;
};

export type EdgeSegment = {
  id: string;
  start: Vector2Like;
  end: Vector2Like;
  thickness: number;
};

export type LoadedMap = {
  id: string;
  name: string;
  viewBox: {
    width: number;
    height: number;
  };
  boardShape: Vector2Like[];
  start: Marker;
  goal: Marker;
  checkpoints: Marker[];
  holes: Marker[];
  edges: EdgeSegment[];
};

export type SideState = {
  side: number;
  strength: number;
};
