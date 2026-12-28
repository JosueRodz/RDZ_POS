import { Delete } from "lucide-react";
import { Button } from "@/components/ui/button";

export const MIN_PIN_LENGTH = 4;

/** Shared numeric PIN pad (LoginScreen staff flow + manager PIN prompt). */
export function PinPad({
  onDigit,
  onBackspace,
}: {
  onDigit: (d: string) => void;
  onBackspace: () => void;
}) {
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "back"];
  return (
    <div className="grid shrink-0 grid-cols-3 gap-3">
      {keys.map((k, i) =>
        k === "" ? (
          <div key={`spacer-${i}`} />
        ) : k === "back" ? (
            <Button
              key={k}
              variant="outline"
              className="h-16 w-full rounded-xl bg-white border-gray-100 text-gray-700 hover:bg-orange-50 hover:border-orange-300 hover:text-gray-900 focus:border-orange-300"
              onClick={onBackspace}
            >
            <Delete className="h-6 w-6" />
          </Button>
        ) : (
            <Button
              key={k}
              variant="outline"
              className="h-16 w-full text-2xl rounded-xl bg-white border-gray-100 text-gray-900 hover:bg-orange-50 hover:border-orange-300 hover:text-orange-600 focus:border-orange-300"
              onClick={() => onDigit(k)}
            >
            {k}
          </Button>
        ),
      )}
    </div>
  );
}
