import type { ReactNode } from "react";

export interface ButtonProps {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  variant?: "primary" | "ghost" | "danger";
}

export function Button(props: ButtonProps) {
  const variant = props.variant ?? "primary";
  return (
    <button
      className={"btn btn-" + variant}
      onClick={props.onClick}
      disabled={props.disabled}
    >
      {props.children}
    </button>
  );
}

export interface BadgeProps {
  children: ReactNode;
  tone?: "ok" | "warn" | "muted" | "danger";
}

export function Badge(props: BadgeProps) {
  return <span className={"badge badge-" + (props.tone ?? "muted")}>{props.children}</span>;
}

export interface CardProps {
  title: string;
  children: ReactNode;
  actions?: ReactNode;
  className?: string;
}

export function Card(props: CardProps) {
  const className = props.className ? "card " + props.className : "card";
  return (
    <section className={className}>
      <header className="card-header">
        <h2>{props.title}</h2>
        {props.actions}
      </header>
      <div className="card-body">{props.children}</div>
    </section>
  );
}
