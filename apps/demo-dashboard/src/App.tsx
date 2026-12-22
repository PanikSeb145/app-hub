import { useState } from "react";
import { Badge, Button, Card } from "@app-hub/ui";

export function App() {
  const [count, setCount] = useState(0);

  return (
    <main style={{ fontFamily: "system-ui", padding: 24 }}>
      <Card title="Demo Dashboard">
        <p>
          Beispiel-App im Monorepo. Zähler: <Badge tone="ok">{count}</Badge>
        </p>
        <Button onClick={() => setCount(count + 1)}>Erhöhen</Button>
      </Card>
    </main>
  );
}
