/**
 * A search box that shows each letter at once, however long the results take
 * to redraw. It owns its text; the page hears about it at low priority.
 */
import { startTransition, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { Input } from "@/components/ui/input";

type Props = Omit<ComponentProps<typeof Input>, "value" | "onChange" | "defaultValue"> & {
  value: string;
  onChange: (term: string) => void;
};

export function SearchBox({ value, onChange, ...input }: Props) {
  const [text, setText] = useState(value);
  const sent = useRef(value);
  useLayoutEffect(() => {
    if (value === sent.current) return; // what was typed here coming back
    sent.current = value;
    setText(value);
  }, [value]);
  return (
    <Input
      {...input}
      value={text}
      onChange={(e) => {
        const term = e.target.value;
        sent.current = term;
        setText(term);
        startTransition(() => onChange(term));
      }}
    />
  );
}
