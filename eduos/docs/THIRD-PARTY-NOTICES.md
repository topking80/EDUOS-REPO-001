# Third-party notices for adapted text

Parts of EduOS's contributor guidance are adapted from open-source projects. Their licences require this notice.

## Ponytail

`AGENTS.md` (the "Smallest complete change" and "Reviewing" sections) and `docs/AUDIT-TEMPLATE.md` adapt rules from Ponytail, https://github.com/DietrichGebert/ponytail.

```
MIT License

Copyright (c) 2026 DietrichGebert

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## diagram-design

`.claude/skills/diagram-design/` is a copy of the diagram-design skill, https://github.com/cathrynlavery/diagram-design (see its `UPSTREAM.md`).

```
MIT License

Copyright (c) 2025 Cathryn Lavery

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Coding server's local AI model

Neither is in this repository. `eduos/deploy/coding-server/offline-model.sh` downloads both at pinned versions and keeps their licences beside them: llama.cpp, https://github.com/ggml-org/llama.cpp (MIT), and the Qwen3.5-4B model, https://huggingface.co/Qwen/Qwen3.5-4B (Apache-2.0).

## Flutter packages

The EduOS phone app (`eduos/mobile/flutter/`) uses three packages from Baseflow's geolocator family, MIT licence, https://github.com/Baseflow/flutter-geolocator, for TRN-GPS: the assigned driver's phone sends the bus's position while the driver's own run is open (owner approved 24 December 2026). Only the Android and Apple parts are used: `geolocator_android`, `geolocator_apple` and `geolocator_platform_interface`. Each package's own `LICENSE` file carries its copyright notice and ships with the app's licence list.

## Keycloak (rehearsal only)

`docker-compose.staging-idp.yml` runs the unmodified `keycloak/keycloak` container image, https://github.com/keycloak/keycloak, licensed under the Apache License 2.0, as a test sign-in provider for the private rehearsal. It is not part of the EduOS app image and is not redistributed.
