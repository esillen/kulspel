const KEYBOARD_SIDE_CODES = [
  'KeyD',
  'KeyE',
  'KeyW',
  'KeyQ',
  'KeyA',
  'KeyZ',
  'KeyX',
  'KeyC'
] as const;

const GAMEPAD_BUTTON_TO_SIDE = [12, 13, 15, 1, 0, 2, 14, 4];

export class InputManager {
  private pressedKeys = new Set<string>();

  constructor() {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.clearKeyboardState);
  }

  dispose() {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.clearKeyboardState);
  }

  getSideStrengths(): number[] {
    const strengths = new Array<number>(8).fill(0);

    KEYBOARD_SIDE_CODES.forEach((code, side) => {
      if (this.pressedKeys.has(code)) {
        strengths[side] = 1;
      }
    });

    const gamepads = navigator.getGamepads?.() ?? [];

    for (const gamepad of gamepads) {
      if (!gamepad) {
        continue;
      }

      for (let side = 0; side < GAMEPAD_BUTTON_TO_SIDE.length; side += 1) {
        const buttonIndex = GAMEPAD_BUTTON_TO_SIDE[side];
        const button = gamepad.buttons[buttonIndex];

        if (button?.pressed) {
          strengths[side] = Math.max(strengths[side], button.value || 1);
        }
      }
    }

    return strengths;
  }

  private onKeyDown = (event: KeyboardEvent) => {
    this.pressedKeys.add(event.code);
  };

  private onKeyUp = (event: KeyboardEvent) => {
    this.pressedKeys.delete(event.code);
  };

  private clearKeyboardState = () => {
    this.pressedKeys.clear();
  };
}
