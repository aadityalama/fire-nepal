"use client";

import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import {
  familyControlClass,
  familyFileControlClass,
  familyLabelClass,
  familyValidationClass,
} from "@/components/family-module/ui/family-input-theme";

export function FamilyFieldLabel({ light, children }: { light: boolean; children: ReactNode }) {
  return (
    <label className={`mb-1 block text-[11px] font-black uppercase tracking-[0.16em] ${familyLabelClass(light)}`}>
      {children}
    </label>
  );
}

export function FamilyFieldError({ light, children }: { light: boolean; children: ReactNode }) {
  return <p className={familyValidationClass(light)}>{children}</p>;
}

export function FamilyInput({
  light,
  className = "",
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { light: boolean }) {
  return <input className={familyControlClass(light, className)} {...rest} />;
}

export function FamilyTextarea({
  light,
  className = "",
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { light: boolean }) {
  return (
    <textarea
      className={`min-h-[100px] resize-y py-3 leading-relaxed ${familyControlClass(light, className)}`}
      {...rest}
    />
  );
}

export function FamilySelect({
  light,
  className = "",
  children,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & { light: boolean; children: ReactNode }) {
  return (
    <select className={familyControlClass(light, className)} {...rest}>
      {children}
    </select>
  );
}

export function FamilyFileInput({
  light,
  className = "",
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { light: boolean }) {
  return <input type="file" className={`${familyFileControlClass(light)}${className ? ` ${className}` : ""}`} {...rest} />;
}
