/** Whether version `a` (X.Y.Z) is higher than version `b`. */
export function isHigherVersion(a: string, b: string): boolean {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  const i = left.findIndex((part, index) => part !== right[index]);
  return i !== -1 && left[i] > right[i];
}
