"use client";

import { useCallback, useEffect, useRef, type ClipboardEvent, type KeyboardEvent } from "react";

const LENGTH = 6;

type OtpSixDigitInputProps = {
  value: string;
  onChange: (digits: string) => void;
  disabled?: boolean;
  autoFocus?: boolean;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
  id?: string;
};

function onlyDigits(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, LENGTH);
}

/**
 * Premium six-box OTP entry: autofocus, paste, arrow/backspace navigation, mobile numeric keyboard.
 */
export function OtpSixDigitInput({
  value,
  onChange,
  disabled,
  autoFocus = true,
  id = "fn-otp",
  ...a11y
}: OtpSixDigitInputProps) {
  const digits = onlyDigits(value).padEnd(LENGTH, " ").slice(0, LENGTH).split("");
  const refs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    if (!autoFocus || disabled) return;
    const firstEmpty = Math.min(onlyDigits(value).length, LENGTH - 1);
    refs.current[firstEmpty]?.focus();
  }, [autoFocus, disabled, value]);

  const emit = useCallback(
    (next: string) => {
      onChange(onlyDigits(next));
    },
    [onChange],
  );

  const setAt = useCallback(
    (index: number, char: string) => {
      const current = onlyDigits(value);
      const arr = current.padEnd(LENGTH, " ").slice(0, LENGTH).split("");
      arr[index] = char;
      const next = arr.join("").replace(/ /g, "");
      emit(next);
      if (char && index < LENGTH - 1) {
        refs.current[index + 1]?.focus();
      }
    },
    [emit, value],
  );

  const onPaste = useCallback(
    (e: ClipboardEvent<HTMLInputElement>) => {
      e.preventDefault();
      const pasted = onlyDigits(e.clipboardData.getData("text"));
      if (!pasted) return;
      emit(pasted);
      const focusIdx = Math.min(pasted.length, LENGTH) - 1;
      refs.current[Math.max(0, focusIdx)]?.focus();
    },
    [emit],
  );

  const onKeyDown = useCallback(
    (index: number, e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Backspace") {
        e.preventDefault();
        const current = onlyDigits(value);
        if (current[index]) {
          const arr = current.split("");
          arr[index] = "";
          emit(arr.join(""));
          return;
        }
        if (index > 0) {
          refs.current[index - 1]?.focus();
          const arr = current.split("");
          arr[index - 1] = "";
          emit(arr.join(""));
        }
        return;
      }
      if (e.key === "ArrowLeft" && index > 0) {
        e.preventDefault();
        refs.current[index - 1]?.focus();
        return;
      }
      if (e.key === "ArrowRight" && index < LENGTH - 1) {
        e.preventDefault();
        refs.current[index + 1]?.focus();
        return;
      }
    },
    [emit, value],
  );

  return (
    <div className="flex justify-center gap-2 sm:gap-2.5" role="group" aria-label="Six-digit verification code">
      {digits.map((d, i) => (
        <input
          key={`${id}-${i}`}
          ref={(el) => {
            refs.current[i] = el;
          }}
          id={i === 0 ? id : undefined}
          type="text"
          inputMode="numeric"
          autoComplete={i === 0 ? "one-time-code" : "off"}
          pattern="[0-9]*"
          maxLength={1}
          disabled={disabled}
          value={d.trim()}
          aria-label={`Digit ${i + 1} of ${LENGTH}`}
          aria-invalid={a11y["aria-invalid"]}
          aria-describedby={a11y["aria-describedby"]}
          onPaste={onPaste}
          onKeyDown={(e) => onKeyDown(i, e)}
          onChange={(e) => {
            const digit = onlyDigits(e.target.value).slice(-1);
            if (!digit) {
              setAt(i, "");
              return;
            }
            setAt(i, digit);
          }}
          className="h-11 w-11 rounded-xl border border-white/10 bg-black/35 text-center font-mono text-xl font-black text-white outline-none ring-emerald-400/30 transition focus:border-emerald-400/40 focus:ring-2 disabled:opacity-50 sm:h-12 sm:w-12 sm:text-2xl"
        />
      ))}
    </div>
  );
}
