import { useEffect, useRef } from "react";
import { Game } from "./game/engine";

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const game = new Game(canvas);
    return () => game.destroy();
  }, []);

  return <canvas ref={canvasRef} className="game-surface" aria-label="Línea del Tiempo — juego de cartas cronológico" />;
}
