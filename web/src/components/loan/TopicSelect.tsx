"use client";

import { useState } from "react";

import { Button, Dialog, Field, FormError, Select, TextInput } from "@/components/ui/form";
import { ApiError, api } from "@/lib/api/client";
import { messages } from "@/lib/i18n";
import { useTopics, useWrite } from "@/lib/query/hooks";

/** «موضوع» with «موضوع جدید» next to it, for a purpose that is not in the list yet. */
export function TopicSelect({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (id: string) => void;
  error?: string;
}) {
  const topics = useTopics();
  const [name, setName] = useState<string | null>(null); // null = dialog closed
  const create = useWrite(async (n: string) => {
    const { id } = await api.createTopic(n);
    await topics.refetch(); // the option must exist before it is selected
    return id;
  });
  const err = create.error instanceof ApiError ? create.error : null;
  const close = () => {
    setName(null);
    create.reset();
  };
  return (
    <>
      <Field label={messages.topic} required error={error}>
        {(a) => (
          <div className="flex gap-2">
            <Select {...a} value={value} onChange={(e) => onChange(e.target.value)}>
              {!value && <option value="">—</option>}
              {topics.data?.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
            <Button className="shrink-0 whitespace-nowrap" onClick={() => setName("")}>
              + {messages.newTopic}
            </Button>
          </div>
        )}
      </Field>
      {name !== null && (
        <Dialog
          open
          onClose={close}
          title={messages.newTopic}
          footer={
            <>
              <Button onClick={close}>{messages.cancel}</Button>
              <Button
                variant="primary"
                disabled={create.isPending || !name.trim()}
                onClick={() =>
                  create.mutate(name, {
                    onSuccess: (id) => {
                      onChange(String(id));
                      close();
                    },
                  })
                }
              >
                {create.isPending ? messages.saving : messages.save}
              </Button>
            </>
          }
        >
          <Field label={messages.topicName} required error={err?.fields.name}>
            {(a) => (
              <TextInput
                {...a}
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            )}
          </Field>
          <FormError
            message={create.error && !err?.fields.name ? messages.errorGeneric : undefined}
          />
        </Dialog>
      )}
    </>
  );
}
