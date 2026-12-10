// The game state's head: its title, the note that says when the music is
// silent here (hidden once the mix is the listener's), Play in Music Logic
// where the game state can start it there, and Reset.
import { Button } from "../../../../primitives/Button/Button.tsx";
import * as styles from "./Head.module.css";

interface Props {
  note: string;
  noteHidden: boolean;
  /** Absent where there is no Music Logic; hidden while it cannot play this. */
  playInMusicLogic?: { hidden: boolean; onPlay: () => void };
  onReset: () => void;
}

export function Head({ note, noteHidden, playInMusicLogic, onReset }: Props) {
  return (
    <div class={styles.root}>
      <strong title="States and game parameters the game sets while this music plays">Game state</strong>
      <span role="status" aria-label="Layer audibility" class={styles.note} hidden={noteHidden}>{note}</span>
      {playInMusicLogic && <Button hidden={playInMusicLogic.hidden} onClick={playInMusicLogic.onPlay}>Play in Music Logic</Button>}
      <Button title="Restore the starting game state and original mix" onClick={onReset}>Reset</Button>
    </div>
  );
}
