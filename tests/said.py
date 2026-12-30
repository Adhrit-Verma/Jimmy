"""D96: what Jimmy told you, spoken or only shown on the pill (a quiet result isn't read aloud)."""


def log(events: list) -> tuple:
    said: list[str] = []

    def add(text):
        if not said or said[-1] != text:
            said.append(text)

    def publish(ev):
        events.append(ev)
        if ev.get("type") in ("toast", "confirm") and ev.get("icon") not in ("heard", "skip"):
            add(ev["text"])
    return publish, add, said
