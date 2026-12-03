/** Anything that turns a prompt into a completion. */
export interface Model {
  readonly name: string;
  complete(prompt: string): Promise<string>;
}
