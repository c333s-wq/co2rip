var RGBLight = pc.createScript('jl7r02');

RGBLight.attributes.add('intensity', { type: 'number', default: 5, title: 'Intensity' });
RGBLight.attributes.add('range', { type: 'number', default: 25, title: 'Range' });
RGBLight.attributes.add('speed', { type: 'number', default: 5, title: 'Color Change Speed' });

RGBLight.prototype.initialize = function() {
    this.lightEntity = new pc.Entity('OmniRGB');
    this.entity.addChild(this.lightEntity);
    
    // Mueve la luz un poco arriba para que ilumine bien
    this.lightEntity.setLocalPosition(0, 8, 0);

    this.light = this.lightEntity.addComponent('light', {
        type: 'omni',
        color: new pc.Color(1, 0, 0),
        intensity: this.intensity,
        range: this.range
    });

    // Esfera de debug para ver dónde está la luz
    const debug = new pc.Entity('DebugSphere');
    this.lightEntity.addChild(debug);
    debug.addComponent('model', { type: 'sphere' });
    debug.setLocalScale(0.4, 0.4, 0.4);

    console.log('✅ RGB Light listo - usando new pc.Color cada frame');
};

RGBLight.prototype.update = function(dt) {
    this.time = this.time || 0;
    this.time += dt * this.speed;

    const r = (Math.sin(this.time) * 0.5 + 0.5);
    const g = (Math.sin(this.time + 2.0944) * 0.5 + 0.5);
    const b = (Math.sin(this.time + 4.1888) * 0.5 + 0.5);

    // ←←← ESTA ES LA LÍNEA QUE ARREGLA TODO
    this.light.color = new pc.Color(r, g, b);
};