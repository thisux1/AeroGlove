<div align="center">
  <img src="./banner.svg?v=3" alt="AeroGlove" width="100%"/>
</div>

> 🇺🇸 [English version](../README.md)

O AeroGlove é uma luva que pilota um quadricóptero pequeno. Um ESP32-S3 nas costas da mão
lê uma IMU, calcula a inclinação da mão e envia comandos de voo por rádio para um
[pyDrone](https://github.com/01studio-lab/pyDrone). Incline a mão e o drone vai para aquele
lado; dê um tranco para cima e ele decola ou pousa. As duas pontas rodam MicroPython.

<p align="left">
  <a href="https://github.com/thisux1/AeroGlove/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/thisux1/AeroGlove/ci.yml?branch=main&style=flat-square&label=testes&labelColor=030712" alt="Testes na branch main" /></a>
  <img src="https://img.shields.io/badge/MicroPython-1.18_|_1.21+-black?style=flat-square&logo=micropython&logoColor=38BDF8&labelColor=030712" alt="MicroPython 1.18 para BLE, 1.21 ou mais novo para ESP-NOW" />
  <img src="https://img.shields.io/badge/ESP32--S3-luva-black?style=flat-square&logo=espressif&logoColor=white&labelColor=030712" alt="ESP32-S3" />
  <img src="https://img.shields.io/badge/IMU-GY--91-black?style=flat-square&labelColor=030712" alt="IMU GY-91" />
  <img src="https://img.shields.io/badge/rádio-ESP--NOW_|_BLE-black?style=flat-square&logo=bluetooth&logoColor=0082FC&labelColor=030712" alt="ESP-NOW ou BLE" />
  <img src="https://img.shields.io/badge/licença-MIT-black?style=flat-square&labelColor=030712" alt="Licença MIT" />
</p>

> **Situação:** esta versão do firmware foi testada em simulação e nos interpretadores
> MicroPython 1.18 e 1.29. Ela ainda não voou em hardware real, e nem o sensor de distância nem
> o Bluetooth do celular encontraram um de verdade. Faça o [teste de bancada](#-teste_de_bancada)
> sem as hélices e depois o [primeiro voo](primeiro-voo.pt-BR.md).

---

### ❯ simulador

<div align="center">
  <img src="./simulator.webp?v=7" alt="Modo imersivo: um drone pequeno passa por aros sobre uma cidade, pilotado pela inclinação de um celular" width="100%"/>
</div>

Voe sem o hardware, no celular ou no computador: **<https://aeroglove.pages.dev>**. A página
roda os próprios arquivos `.py` deste repositório, luva e receptor, em MicroPython compilado
para WebAssembly.

**O celular é a luva.** No computador, *Pilotar com o celular* mostra um código. Leia com a
câmera, e inclinar o celular pilota o drone na tela grande. De preferência com os dois no mesmo
Wi-Fi, onde eles se falam direto.

**Ou o celular é tudo**, no modo imersivo. Dos dois jeitos, o acelerômetro e o giroscópio dele são
escritos nos registradores do MPU-9250 simulado, e o firmware faz o resto: calibração, filtro
Madgwick, gestos. Incline para voar, dê um tranco para cima para decolar. Inclinar para a frente
e para o lado faz a curva; deslizar o dedo vira no lugar.

São dois lugares para voar, cada um com os seus aros e o seu recorde:

- **A cidade.** Subir a avenida, cruzar o centro até o rio, passar por baixo da ponte e voltar
  por cima das casas. Paredes, telhados, água e pontes são sólidos. É uma maquete 1:8, então o
  mesmo drone pequeno, com a mesma física, atravessa tudo em um minuto.
- **O sótão.** Uma sala em tamanho real, para treinar para o drone de verdade.

Passe pelos aros, veja em cada um quanto está à frente ou atrás da sua melhor volta e tente de
novo. Na cidade, bater custa tempo, não a volta: o drone reaparece no último aro com o relógio
correndo. No sótão a batida encerra o voo, como aconteceria com o drone de verdade.

Para testar as suas mudanças no celular:

```bash
python sim/serve.py            # mostra um endereço e um QR code para o celular
```

Os navegadores só liberam os sensores de movimento em HTTPS, então cada execução cria um
certificado próprio e o celular avisa: siga para o site. Celular e computador precisam estar
no mesmo Wi-Fi. É preciso ter o comando `openssl`; o QR code usa o `qrencode`.

No computador, `python -m http.server` basta: abra <http://localhost:8000/sim/>.

| Teclas | |
| :--- | :--- |
| `W` `A` `S` `D`, ou arrastar a mão | Inclinar |
| `Q` `E` | Virar |
| `R` `F` | Subir, descer |
| `Espaço` | Decolar, pousar. Segurar 1 s corta os motores |
| `G` | Tranco |
| `C` | Câmera atrás ou a bordo, no modo imersivo |

<div align="center">
  <img src="./simulator-panel.webp?v=7" alt="A página no computador: visão do voo, controles da mão e um painel que segue o sinal da mão ao rádio e ao drone" width="100%"/>
</div>

O painel lateral segue o sinal: mão, rádio, drone. Quebre onde quiser: desconecte o sensor,
perca pacotes, corte o link, e veja o failsafe agir. Gaste a bateria, ou voe contra a janela
do sótão com e sem o freio de obstáculo.

No terminal, sem navegador e sem dependências: `python sim/fly.py`.

A física do drone e o PID dele são nossos, não da 01Studio. Servem para conferir lógica e
direções, não para prever como um pyDrone real se comporta.

---

### ❯ gestos

| Mão | Drone |
| :--- | :--- |
| Inclinar para frente, trás, esquerda, direita | Vai para aquele lado. Velocidade máxima a 30° |
| Girar o punho | Gira enquanto o punho está girando |
| Tranco rápido para cima, mão nivelada | Decola, ou pousa se estiver voando |
| Botão de ação, toque | Decola, ou pousa se estiver voando |
| Botão de ação, segurar 1 s | **Corta os motores na hora** |
| Botões de subir e descer | Sobe ou desce enquanto pressionado |

Os botões são opcionais, mas sem eles não há parada de emergência nem controle de altura.
Se o tranco atrapalhar, use `FLICK_ENABLED = False`.

---

### ❯ cadeia_de_sinal

<div align="center">
  <img src="./architecture.pt-BR.svg?v=4" alt="Sensor, filtro Madgwick, rádio, receptor, pyDrone" width="100%"/>
</div>

1. **Ler.** Uma leitura I2C de 14 bytes por ciclo traz aceleração e velocidade de rotação.
2. **Fundir.** Um filtro Madgwick (β = 0,08) transforma isso em roll e pitch, 100 vezes por
   segundo. Amostras feitas com a mão acelerando não contam como gravidade.
3. **Moldar.** Uma zona morta esconde o tremor e uma curva expo suaviza o centro. O yaw é a
   velocidade de giro em torno da vertical, então não acumula deriva.
4. **Enviar.** ESP-NOW a 100 Hz ou BLE a 20 Hz.
5. **Voar.** O receptor confere cada pacote e chama `drone.DRONE.control()`. Os PIDs de
   atitude e altura rodam dentro do firmware do pyDrone.

**Se a luva ficar muda:** depois de 0,2 s os comandos vão para o neutro e o drone paira;
depois de 1 s ele pousa. Nunca decola de novo sozinho. Uma luva com o sensor quebrado para
de transmitir de propósito, e acontece o mesmo; só o botão de ação continua funcionando, para
pousar ou cortar os motores. Depois de um pouso desses a luva ainda acha que está voando: o
primeiro toque só confirma o pouso, o segundo decola. O mesmo acontece depois de um toque para
decolar com o drone ainda descendo, que ele ignora: acima de 15 cm, por até 10 s.

**O drone responde** cinco vezes por segundo com bateria, altura e estado. Abaixo de 3,3 V em
voo ele avisa a luva; abaixo de 3,1 V por 2,5 s ele pousa, e só decola de novo depois da troca
da bateria. No chão, 3,3 V já é pouco para decolar. Com um LED, um buzzer ou um motor de
vibração em `ALERT_PIN` você sente na mão: dois pulsos curtos para bateria fraca, pulsos rápidos
quando ele está pousando por causa dela, um ronronar enquanto o freio de obstáculo age.

---

### ❯ hardware

| Peça | Para quê |
| :--- | :--- |
| Placa ESP32-S3 (ou ESP32) | Computador da luva |
| Módulo GY-91 (MPU-9250 ou MPU-6500, mais BMP280) | Sensor de movimento |
| 3 botões, opcionais | Ação, subir, descer |
| LiPo de 3,7 V e carregador TP4056 com proteção | Alimentação da luva |
| [pyDrone](https://github.com/01studio-lab/pyDrone) | Aeronave |
| LED, buzzer ou motor de vibração, opcional | Avisos, na luva |
| Módulo VL53L1X, opcional | Freio de obstáculo, no drone |

| Pino da luva | Liga em |
| :--- | :--- |
| 3,3 V, GND | VCC, GND do GY-91 |
| GPIO 8 / GPIO 9 | SDA / SCL do GY-91 |
| GPIO 1 / GPIO 2 / GPIO 3 | Botão de subir / descer / ação, outro lado no GND |

Pinos, rádio e sensibilidade ficam em `controller/glove_config.py`. Os pinos padrão são para
o ESP32-S3. Num ESP32 clássico escolha outros: nele os GPIO 8 e 9 são da memória flash, e o 1
e o 3 da porta serial.

**Escolha o rádio pelo seu pyDrone:**

| Firmware do pyDrone | ESP-NOW | BLE |
| :--- | :---: | :---: |
| v1.0 (MicroPython 1.18) | não | sim |
| v1.1 (2026) | sim | sim |

Use o mesmo `LINK` em `controller/glove_config.py` e `drone/drone_config.py`. A luva em si
precisa de MicroPython 1.21 ou mais novo para usar ESP-NOW.

**Freio de obstáculo.** Um sensor laser VL53L1X no nariz, apontado 15° para cima, ligado no
conector de expansão do pyDrone:

| VL53L1X | pyDrone |
| :--- | :--- |
| VIN, GND | 3V3, GND |
| SDA / SCL | GPIO 1 / GPIO 6 |

Depois use `OBSTACLE_BRAKE = True` e `FLIGHT_MODE = 1` em `drone/drone_config.py`. Ele limita o
comando para frente pela distância e pela rapidez com que ela diminui, e só inclina para trás
para parar. No simulador ele para a uns 70 cm da parede.

Um drone inclinado vê o chão antes da parede, ainda mais voando baixo, então o freio também
segura a velocidade ao que consegue parar dentro do que enxerga. Para isso ele confia na altura
do drone, que vem do barômetro: com a leitura 30 cm abaixo do real, o pior drone simulado parou a
12 cm da parede. Ele só olha para frente: não vê os lados nem atrás, e vidro ou superfície preta
podem não responder. Se o sensor morrer em voo, o drone avisa e avança devagar. Se faltar ao
ligar, o drone não voa.

---

### ❯ gravar

```bash
pip install esptool mpremote
```

**1. MicroPython na luva**, com a imagem da sua placa em
[micropython.org](https://micropython.org/download/). Para um ESP32-S3:

```bash
esptool --chip esp32s3 erase-flash
esptool --chip esp32s3 write-flash 0 <firmware.bin>
```

Não faça isso no pyDrone: uma imagem comum do MicroPython não tem o controlador de voo dele.

**2. A luva**

```bash
python flash.py glove            # se precisar: --port COM3 ou --port /dev/ttyUSB0
```

**3. O drone.** Isto substitui o `main.py` de fábrica, então guarde uma cópia:

```bash
mpremote fs cp :main.py factory_main.py
python flash.py drone
```

Com `LINK = "ble"` a luva também pilota um pyDrone que ainda roda o exemplo Bluetooth de
fábrica. Esse exemplo **não tem failsafe**: nada nele reage à perda do link.

**4. Parear, no ESP-NOW.** O drone mostra o endereço MAC ao ligar. Copie para `DRONE_MAC` em
`controller/glove_config.py` e grave a luva de novo.

---

### ❯ calibrar

**Orientação, uma vez.** Com a luva já gravada, rode o monitor e mova a mão:

```bash
mpremote run controller/imu_monitor.py
```

Para frente deve dar pitch positivo, para a direita roll positivo, e o punho no sentido
horário yaw positivo. Se não der, mude `MOUNT` em `controller/glove_config.py`.

**Acelerômetro, uma vez por sensor.** Módulos baratos chegam a errar 0,2 g. Este roteiro
passa pelas seis faces do módulo e salva `accel_cal.json` na placa:

```bash
mpremote run controller/accel_calibrate.py
```

**Pose neutra, automática.** Sempre que ligar, deixe a mão nivelada e firme por um segundo.
O tremor normal não atrapalha. Essa pose vira o centro.

---

### ❯ teste_de_bancada

> **Sem as hélices** em todos os passos.

1. Ligue o drone numa superfície plana e espere `ready` na porta serial dele.
2. Ligue a luva com a mão nivelada e parada, até ela mostrar `calibrated`.
3. Decole com um toque. Os motores giram.
4. Incline para frente: os motores de trás aceleram. Para a direita: os da esquerda aceleram.
5. Gire o punho no sentido horário: os motores dianteiro direito e traseiro esquerdo, ou o
   outro par, mudam de velocidade juntos. Com as hélices, o nariz deve girar no sentido horário.
6. Desligue a luva. Depois de um segundo o drone mostra `failsafe` e começa a pousar.
7. Decole de novo e segure o botão de ação: os motores param em até um segundo.

O drone sozinho, com bateria, altura e freio de obstáculo, e os motores desligados:

```bash
mpremote run drone/drone_monitor.py
```

Só então coloque as hélices e siga o [roteiro do primeiro voo](primeiro-voo.pt-BR.md).

---

### ❯ relatório_de_voo

A luva grava cada voo e salva alguns segundos depois do pouso. Ligue a luva no computador e
pergunte:

```bash
python flight_report.py --fetch
```

```text
logs/flight-001.log: 22 s in the air, up to 0.80 m

  ok  battery  4.19 V at take-off, 3.90 V at the lowest in flight, 4.13 V at the end
  ok  height   10 s of hover from 0:02: 78 to 80 cm, spread 0 cm, drift +0 cm
  ok  link     the drone answered all the way
  ok  timing   slowest round of the glove 10 ms, at 0:00
  ok  roll     the drone reports leaning with the stick (+1.00)
  ok  pitch    the drone reports leaning with the stick (+0.90)
  --  event    braking for an obstacle once, from 0:16, 1.2 s in all
```

Esse aí é simulado. Os cinco últimos voos ficam na luva; `--csv` grava todas as amostras.

---

### ❯ celular_como_luva

<div align="center">
  <img src="./pilot.webp" alt="A página de pilotagem em voo: bateria e altura no topo, subir e descer à esquerda, pousar à direita, um nível de bolha no meio" width="80%"/>
</div>

Ainda sem a luva? Um celular Android com Chrome pilota o pyDrone real por Bluetooth. A página
roda o firmware da luva sobre os sensores do próprio celular.

1. Use `LINK = "ble"` em `drone/drone_config.py` e grave o drone.
2. Abra <https://aeroglove.pages.dev/sim/pilot> no celular.
3. Conecte, segure o celular do jeito que vai pilotar e toque para decolar.

Ele só decola com o programa deste repositório no drone, porque o de fábrica não pousa quando
deixa de ouvir o celular. Uma ligação, o botão de bloqueio, outro aplicativo ou sair da página
pousam o drone. Depois do voo a página oferece o registro para o `flight_report.py`.

Para voar com a sua própria cópia da página, use um cabo USB, porque o Chrome pode recusar o
Bluetooth no endereço do `sim/serve.py`, que tem um certificado sem assinatura: `python -m http.server`, `adb reverse tcp:8000 tcp:8000`, e abra
<http://localhost:8000/sim/pilot.html> no celular. O iPhone não tem Bluetooth no navegador.

---

### ❯ protocolo

Quadro ESP-NOW, 14 bytes, big-endian. Positivo é direita, frente, horário e cima.

| Bytes | Campo |
| :--- | :--- |
| 0-1 | Número de sequência |
| 2-9 | Throttle, roll, pitch, yaw: 1000 a 2000, neutro 1500 |
| 10-11 | Temperatura da luva, (°C + 40) × 10 |
| 12 | Versão (4 bits altos), ação (4 bits baixos): 1 decolar, 2 pousar, 3 cortar |
| 13 | Checksum XOR |

O BLE usa o pacote de 8 bytes do pyController da 01Studio sobre o serviço Nordic UART.

A resposta tem 20 bytes: os 18 do exemplo de fábrica, para que o controle original continue
lendo, e mais dois.

| Bytes | Campo |
| :--- | :--- |
| 0-17 | Nove valores + 32768: roll, pitch, yaw (0,01°), quatro comandos, bateria (10 mV), altura (cm) |
| 18 | `0xA0` mais sinais: 1 no ar, 2 bateria fraca, 4 bateria no fim, 8 freando, 16 avanço limitado por falta de visão |
| 19 | Distância à frente em unidades de 2 cm, 0 quando não vê nada |

O ESP-NOW acrescenta a versão e um checksum. Está tudo em `shared/protocol.py`.

---

### ❯ desenvolvimento

```bash
python -m unittest discover -s tests   # drivers, filtro, gestos, protocolo, voos inteiros
npm ci && npm test                     # o mesmo firmware em MicroPython de verdade
node tests/smoke.mjs                   # o primeiro minuto do simulador, no Chrome que você tem
```

Os testes imitam o hardware no nível dos registradores, então os drivers reais rodam, e
usam a lista exata de arquivos que o `flash.py` copia.

<pre lang="text"><code>controller/     firmware da luva
  glove_config.py     pinos, rádio, sensibilidade
  glove.py            loop principal: sensor, comandos, rádio
  gestures.py         curva dos comandos, tranco, lógica do botão, avisos
  flight_log.py       grava cada voo
  imu_madgwick.py     filtro de orientação
  gy91.py · mpu925x.py · bmp280_min.py     drivers dos sensores
  espnow_tx.py · ble_nus_client.py         rádios
  imu_monitor.py · accel_calibrate.py      ferramentas de bancada, rodam do computador
drone/          firmware do receptor, roda no pyDrone
  drone_config.py     rádio, tempos do failsafe, altura de decolagem
  receiver.py         validação dos comandos e failsafe
  battery.py          quando avisar e quando pousar
  brake.py · vl53l1x.py     freio de obstáculo e o sensor dele
  espnow_rx.py · ble_nus_server.py         rádios
  drone_monitor.py    ferramenta de bancada, roda do computador
shared/         protocol.py, vai nas duas placas
sim/            simulador
  serve.py            abre para um celular por HTTPS
  start.js · app.js · controls.js · panel.js · text.js      a página, os controles e os textos
  firmware.js · files.js · browser.py       roda os .py dentro da página
  phone.js · cockpit.js     celular como luva, modo imersivo
  glove.* · remote.js · link.js     celular como luva de outra tela
  pilot.* · bluetooth.js    página que pilota um drone real
  scene.js · chase.js · governor.js     câmeras, e quão nítida é a imagem
  model.js · sparks.js · sound.js       drone e luva, o que se ouve
  course.js · coach.js · save.js                   aros e voltas, dicas, recorde
  attic.js · solids.js · interior.js · air.js      o sótão e a luz dele
  plan.js                   a cidade como dados, para o desenho e para as paredes
  city.js · sky.js · grain.js       monta a cidade, ilumina e dá textura
  buildings.js · facade.js · streets.js · river.js · gardens.js      do que ela é feita
  trees.js · props.js · dressing.js      o que fica nela
  traffic.js · traffic-view.js · people.js · birds.js · shade.js      o que anda nela, e as sombras
  fakehw.py · quad.py · room.py · world.py      hardware falso, quadricóptero, paredes
  fly.py                    um voo no terminal
pair/ · functions/     apresentam o celular à tela, no Cloudflare
tests/          testes em CPython, MicroPython e navegador
docs/           roteiro do primeiro voo, este README
flash.py        copia o firmware para a placa
flight_report.py     explica os voos gravados
publish.py      publica o simulador no Cloudflare
tools/bake.mjs  calcula a luz do sótão, salva em sim/light.webp
tools/props.mjs junta os modelos de tools/props em sim/props.glb</code></pre>

A luz do sótão é calculada antes. Depois de mudar `sim/attic.js`, `sim/solids.js` ou
`sim/course.js`, rode `npm ci` uma vez e `node tools/bake.mjs`, que precisa do ImageMagick e
leva alguns minutos. O `npm test` avisa quando a imagem é de outra sala.

Os postes, os barcos e o que fica nos telhados também são escritos em código, um script para
cada em `tools/props`, para o [Sculta](https://github.com/wrong-nebula/sculta); os veículos
estão em `tools/props/vehicles.py`. Depois de mudar algum, rode
`SCULTA=caminho/do/sculta node tools/props.mjs`.

---

### ❯ referências

- [pyDrone](https://github.com/01studio-lab/pyDrone), 01Studio: aeronave, controlador de voo
  e formato do pacote Bluetooth
- Imagens, bibliotecas, fonte e código de outras pessoas, com as licenças: [CREDITS.md](../CREDITS.md)
- S. O. H. Madgwick (2010), *An efficient orientation filter for inertial and
  inertial/magnetic sensor arrays*

Feito por **Thiago Araújo** ([@thisux1](https://github.com/thisux1)), sob a
[Licença MIT](../LICENSE).
