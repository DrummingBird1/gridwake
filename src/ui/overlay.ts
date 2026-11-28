// Toast notices. Text only; positions use logical properties.

export class Toasts {
  constructor(
    private readonly root: HTMLElement,
    private readonly seconds = 3.5,
  ) {
    root.setAttribute('role', 'status');
    root.setAttribute('aria-live', 'polite');
  }

  show(text: string): void {
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = text;
    this.root.appendChild(toast);
    while (this.root.children.length > 4) this.root.firstElementChild?.remove();
    setTimeout(() => toast.classList.add('is-leaving'), this.seconds * 1000);
    setTimeout(() => toast.remove(), this.seconds * 1000 + 400);
  }
}
