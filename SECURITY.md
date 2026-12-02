# Security policy

Periphy talks directly to USB devices, so bugs can matter.

Please **do not open a public issue** for:
- a way to make Periphy send data to a device it should not touch (bypassing Experimental mode,
  a vendor write gate, or the usage-page deny list);
- anything that could damage hardware (firmware, bootloader or flash commands);
- code execution through device packs, reports or IPC.

Report it privately through GitHub's **Report a vulnerability** button (Security tab) instead.
We aim to answer within 7 days.

Device packs are data, but they are reviewed like code: they decide which bytes reach your hardware.
