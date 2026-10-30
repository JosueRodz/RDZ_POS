import { Card, CardContent } from "@/components/ui/card";
import { useI18n, type DictKey } from "@/lib/i18n";

interface StubScreenProps {
  nameKey: DictKey;
  milestone: string;
}

export function StubScreen({ nameKey, milestone }: StubScreenProps) {
  const t = useI18n((s) => s.t);
  return (
    <div className="flex h-full items-center justify-center p-8">
      <Card className="w-full max-w-md">
        <CardContent className="flex flex-col gap-2 p-8 text-center">
          <h2 className="text-2xl font-semibold">{t(nameKey)}</h2>
          <p className="text-muted-foreground">
            {t("stub.body", { milestone })}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
