# Using Pit Wall

The opening screen compares the two quickest verified laps by different drivers. The header sets a season, weekend and session for all seven views. Changing a lap’s session in Telemetry affects only that side of the comparison. Cross-session comparisons stay within one weekend and require a common track reference.

## Reading the traces

- Cyan identifies the first lap and orange the second. The lap labels, numeric gaps, sector leaders and turn winners carry the same information in text.
- A positive delta means the first lap is ahead. Its value at the line is the second lap time minus the first.
- The map colours each 100 m segment using the time gained there. Grey indicates a difference inside the resolution band. The trace shows cumulative time, so the map colour and the sign of the delta can legitimately differ.
- The cursor synchronises distance, channel values and track position. The initial focus is the numbered turn with the largest absolute difference. Full lap, sector and custom ranges share the same distance axis.
- A dash means the quantity is unavailable. Brake is a binary channel. The acceleration plot is a 100 m average. The gear and engine channels are optional.
- Selecting a turn from the field rankings opens two actual laps. For clean-lap medians the example lap is the closest in turn time. Individual readings on that example can differ from the medians.

## Making comparisons

Development keeps the field baseline consistent with tyre and flag filters. The two-driver mean disappears if one teammate has no qualifying sample. The full field is shown for the highlighted session. Use the gap link to inspect both traces and tyre ages.

On small screens the map and turn inspector follow the traces, and wide tables scroll within their own area. Light and dark themes share the same measurement conventions. Command K opens the keyboard search. The archive menu shows the current download and returns to the latest session.
