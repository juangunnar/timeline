export interface CardDef {
  id: string;
  name: string;
  year: number; // negativo = a. C.
  category: string;
  description: string;
  /** mapa de píxeles 16x12 — '.' es transparente */
  art: string[];
  /** paleta: carácter -> color */
  pal: Record<string, string>;
  /** tinte de acento de la ficha (borde/sello) */
  accent: string;
}

export type Phase = "menu" | "rules" | "playing" | "end";

export interface TimelineCard {
  def: CardDef;
  x: number; // posición actual (animada)
  born: number; // t de inserción (para pulso/brillo)
  revealed: boolean;
}

export interface HandCard {
  def: CardDef;
  x: number;
  y: number;
  vx: number;
  vy: number;
  scale: number;
  t: number; // tiempo desde que existe
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  kind: "spark" | "dust" | "ink" | "mote";
  spin: number;
}

export interface FloatText {
  x: number;
  y: number;
  text: string;
  sub?: string;
  life: number;
  maxLife: number;
  color: string;
  big?: boolean;
}
