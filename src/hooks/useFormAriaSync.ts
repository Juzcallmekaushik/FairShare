import { useEffect, type RefObject } from 'react';

/**
 * Synchronizes aria-invalid and aria-describedby with CSS :user-invalid,
 * plus provides a WeakMap fallback for browsers lacking :user-invalid.
 */
export function useFormAriaSync(formRef: RefObject<HTMLFormElement | null>) {
  useEffect(() => {
    const form = formRef.current;
    if (!form) return;

    const supportsUserInvalid =
      typeof CSS !== 'undefined' && CSS.supports('selector(:user-invalid)');
    const dirtyState = new WeakMap<Element, { interacted: boolean; blurred: boolean }>();

    const linkError = (el: HTMLElement, shown: boolean) => {
      const errorId = el.dataset.error;
      if (!errorId) return;
      const ids = (el.getAttribute('aria-describedby') || '')
        .split(/\s+/)
        .filter((id) => id && id !== errorId);
      if (shown) ids.push(errorId);
      if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
      else el.removeAttribute('aria-describedby');
    };

    const syncElement = (el: EventTarget | null) => {
      if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) {
        return;
      }
      if (supportsUserInvalid) {
        const invalid = el.matches(':user-invalid');
        el.setAttribute('aria-invalid', invalid ? 'true' : 'false');
        linkError(el, invalid);
      } else {
        const valid = el.validity.valid;
        el.classList.toggle('user-invalid-fallback', !valid);
        el.setAttribute('aria-invalid', valid ? 'false' : 'true');
        linkError(el, !valid);
      }
    };

    form.querySelectorAll('input, select, textarea').forEach((el) => {
      if (!el.hasAttribute('aria-invalid')) {
        el.setAttribute('aria-invalid', 'false');
      }
    });

    const onBlur = (e: FocusEvent) => {
      const target = e.target as HTMLElement;
      if (!supportsUserInvalid) {
        const s = dirtyState.get(target) ?? { interacted: false, blurred: false };
        s.blurred = true;
        dirtyState.set(target, s);
        if (s.interacted) syncElement(target);
      } else {
        syncElement(target);
      }
    };

    const onInput = (e: Event) => {
      const target = e.target as HTMLElement;
      if (!supportsUserInvalid) {
        const s = dirtyState.get(target) ?? { interacted: false, blurred: false };
        s.interacted = true;
        dirtyState.set(target, s);
        if (s.blurred) syncElement(target);
      } else {
        syncElement(target);
      }
    };

    const onInvalid = (e: Event) => {
      const target = e.target as HTMLElement;
      dirtyState.set(target, { interacted: true, blurred: true });
      syncElement(target);
    };

    form.addEventListener('blur', onBlur, true);
    form.addEventListener('input', onInput);
    form.addEventListener('change', onInput);
    form.addEventListener('invalid', onInvalid, true);

    return () => {
      form.removeEventListener('blur', onBlur, true);
      form.removeEventListener('input', onInput);
      form.removeEventListener('change', onInput);
      form.removeEventListener('invalid', onInvalid, true);
    };
  }, [formRef]);
}
