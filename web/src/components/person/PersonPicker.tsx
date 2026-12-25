"use client";

import { useState } from "react";

import { NewPersonDialog } from "@/components/person/NewPersonDialog";
import { type PickedPerson, PersonCombobox } from "@/components/ui/PersonCombobox";

/** Person picker with «عضو جدید» inline. */
export function PersonPicker({
  value,
  onChange,
  invalid,
  id,
  describedBy,
}: {
  value: PickedPerson | null;
  onChange: (p: PickedPerson | null) => void;
  invalid?: boolean;
  id?: string;
  describedBy?: string;
}) {
  const [creating, setCreating] = useState<string | null>(null);
  return (
    <>
      <PersonCombobox
        id={id}
        value={value}
        onChange={onChange}
        invalid={invalid}
        describedBy={describedBy}
        onCreateNew={(name) => setCreating(name)}
      />
      {creating !== null && (
        <NewPersonDialog
          initialName={creating}
          onClose={() => setCreating(null)}
          onCreated={(p) => {
            onChange(p);
            setCreating(null);
          }}
        />
      )}
    </>
  );
}
