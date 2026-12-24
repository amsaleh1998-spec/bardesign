"""Speaks every line of lines.json into <work folder>/vo. Usage: python3 tts.py <work folder> [voice]"""
import json,os,sys,numpy as np,soundfile as sf
from kokoro_onnx import Kokoro
S=sys.argv[1]; voice=sys.argv[2] if len(sys.argv)>2 else 'af_heart'
os.makedirs(S+'/vo',exist_ok=True)
k=Kokoro(S+'/tts/kokoro-v1.0.onnx',S+'/tts/voices-v1.0.bin'); out={}
for id,text,_ in json.load(open(os.path.dirname(os.path.abspath(__file__))+'/lines.json')):
    a,sr=k.create(text,voice=voice,speed=1.0,lang='en-us')
    idx=np.where(np.abs(a)>0.004)[0]; a=a[max(0,idx[0]-int(.03*sr)):idx[-1]+int(.12*sr)]
    sf.write(f'{S}/vo/{id}.wav',a,sr); out[id]=round(len(a)/sr,3); print(id,out[id],flush=True)
json.dump(out,open(S+'/vo/durations.json','w'),indent=1); print('total',round(sum(out.values()),1))
