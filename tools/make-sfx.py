# 효과음 팩 대신 쓰는 GYU 소리 두 개를 만든다 (48kHz 16-bit mono).
#   python3 tools/make-sfx.py                    총알 피격음(gyu_bullet_hit) 합성
#   python3 tools/make-sfx.py "플레어건.mp3"      + 플레어건 발사음(gyu_flare) 을 녹음에서 잘라 냄 (ffmpeg 필요)
import array, math, os, random, subprocess, sys, wave

SR = 48000
OUT = os.path.join(os.path.dirname(__file__), '..', 'assets', 'sfx', '06_special')
FLARE_START, FLARE_LENGTH, FLARE_FADE = 2.272, 1.60, 0.70  # 초: 발사 직전 ~ 쉭 올라가는 꼬리, 끝 0.7초는 줄이기


def save(name, samples, peak_db=-1.2):
    top = max(abs(x) for x in samples) or 1
    k = 10 ** (peak_db / 20) / top
    data = array.array('h', (int(round(x * k * 32767)) for x in samples))
    with wave.open(os.path.join(OUT, name + '.wav'), 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes(data.tobytes())


def lowpass(xs, hz):
    a = 1 - math.exp(-2 * math.pi * hz / SR)
    y, out = 0.0, []
    for x in xs:
        y += a * (x - y)
        out.append(y)
    return out


def highpass(xs, hz):
    return [x - y for x, y in zip(xs, lowpass(xs, hz))]


# 총알이 몸에 박히는 소리: 날카로운 "딱" → 살에 박히는 "퍽" → 낮게 울리는 "쿵"
def bullet_hit():
    rnd = random.Random(20261129)  # 고정 시드: 매번 같은 소리
    n = int(SR * 0.26)
    t = [i / SR for i in range(n)]
    noise = [rnd.uniform(-1, 1) for _ in range(n)]
    crack = highpass(noise, 2500)
    meat = highpass(lowpass(lowpass(noise, 1400), 1400), 180)
    tail = lowpass(lowpass(noise, 500), 500)
    phase, out = 0.0, []
    for i in range(n):
        s = t[i]
        phase += 2 * math.pi * (52 + 150 * math.exp(-s / 0.022)) / SR  # 낮아지는 음
        x = (0.85 * crack[i] * math.exp(-s / 0.0035)
             + 3.2 * meat[i] * math.exp(-s / 0.030)
             + 1.05 * math.sin(phase) * math.exp(-s / 0.055)
             + 1.8 * tail[i] * math.exp(-s / 0.075))
        fade = min(1.0, s / 0.0005, (n - i) / (SR * 0.03))
        out.append(math.tanh(1.7 * x) * fade)  # 살짝 눌러서 두껍게
    save('gyu_bullet_hit', out, peak_db=-2.5)  # 다른 강타 소리와 비슷한 크기


def flare(src):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-ss', str(FLARE_START), '-t', str(FLARE_LENGTH), '-i', src,
                          '-ac', '1', '-ar', str(SR), '-f', 's16le', '-'], check=True, capture_output=True).stdout
    xs = [v / 32768 for v in array.array('h', raw)]
    n = len(xs)
    save('gyu_flare', [x * min(1.0, i / (SR * 0.004), ((n - i) / (SR * FLARE_FADE)) ** 1.5) for i, x in enumerate(xs)])


if __name__ == '__main__':
    bullet_hit()
    if len(sys.argv) > 1:
        flare(sys.argv[1])
