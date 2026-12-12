var V1985 = pc.createScript('v1985');

V1985.prototype.initialize = function() {

	if (typeof GameManager !== "undefined") {
		GameManager.prototype.update = function(dt) {    
			if(this.BloodScreenUI.element.opacity > 0){
				this.BloodScreenUI.element.opacity -= dt * 1;
			}

			if(this.HitmarkUI.element.opacity > 0){
				this.HitmarkUI.element.opacity -= dt * 1.5;
			}    

			if(this.VehicleUI.enabled === true){
				if(this.VHitmarkUI.element.opacity > 0){
					this.VHitmarkUI.element.opacity -= dt * 1.5;
				}
			}

			if(this.EnterCode.enabled === true && IsMobile === false){
				if (this.app.keyboard.wasPressed(pc.KEY_1) || this.app.keyboard.wasPressed(pc.KEY_NUMPAD_1)) {
					this.EnterKey("1");
				}else if (this.app.keyboard.wasPressed(pc.KEY_2) || this.app.keyboard.wasPressed(pc.KEY_NUMPAD_2)) {
					this.EnterKey("2");
				}else if (this.app.keyboard.wasPressed(pc.KEY_3) || this.app.keyboard.wasPressed(pc.KEY_NUMPAD_3)) {
					this.EnterKey("3");
				}else if (this.app.keyboard.wasPressed(pc.KEY_4) || this.app.keyboard.wasPressed(pc.KEY_NUMPAD_4)) {
					this.EnterKey("4");
				}else if (this.app.keyboard.wasPressed(pc.KEY_5) || this.app.keyboard.wasPressed(pc.KEY_NUMPAD_5)) {
					this.EnterKey("5");
				}else if (this.app.keyboard.wasPressed(pc.KEY_6) || this.app.keyboard.wasPressed(pc.KEY_NUMPAD_6)) {
					this.EnterKey("6");
				}else if (this.app.keyboard.wasPressed(pc.KEY_7) || this.app.keyboard.wasPressed(pc.KEY_NUMPAD_7)) {
					this.EnterKey("7");
				}else if (this.app.keyboard.wasPressed(pc.KEY_8) || this.app.keyboard.wasPressed(pc.KEY_NUMPAD_8)) {
					this.EnterKey("8");
				}else if (this.app.keyboard.wasPressed(pc.KEY_9) || this.app.keyboard.wasPressed(pc.KEY_NUMPAD_9)) {
					this.EnterKey("9");
				}else if (this.app.keyboard.wasPressed(pc.KEY_0) || this.app.keyboard.wasPressed(pc.KEY_NUMPAD_0)) {
					this.EnterKey("0");
				}
			}

			if(this.PreviewCameraMain && this.PreviewCameraMain.enabled === true){
				this.PreviewCameraTime += dt;
			}else{
				this.PreviewCameraTime = 0;
			}

			if(IsMobile === false){
				if(this.PreviewCameraTime >= 0.3){
					if (this.app.mouse.isPressed(pc.MOUSEBUTTON_LEFT)){
						this.ClearPreviewCameraMainTimeout();
					}
				}
			}

			if (GameManager.updateVehicleKey.call(this, dt)) return;

			this.accumulatedTime += dt;

			if (this.accumulatedTime >= this.intervalTime) {
				if(this.IsMapEditor() === false) {
					if(this.vehicleControlled || this.lastRide) {
						let v = this.vehicleControlled;
						if(!this.vehicleControlled) {
							v = this.lastRide;
						}

						let name = this.SmartFoxServer.GetVehicleName(v);
						this.SmartFoxServer.SyncVehicle(v, name);

						if(!this.lastRide){
							this.accumulatedTimeSendHide += dt;

							if (this.accumulatedTimeSendHide >= 0.1) {
								this.accumulatedTimeSendHide = 0;

								this.SmartFoxServer.SendHidePlayerPos(v);
							}
						}
					}

					if(this.vehiclepassengerControlled) {
						this.accumulatedTimeSendHide += dt;

						if (this.accumulatedTimeSendHide >= 0.1) {
							this.accumulatedTimeSendHide = 0;

							this.SmartFoxServer.SendHidePlayerPos(this.vehiclepassengerControlled);
						}
					}
				}

				this.accumulatedTime -= this.intervalTime; // Resta el tiempo del intervalo para prepararte para la próxima ejecución
			}
			
			this.PlayerTextInfo.enabled = false;

			this.passengerMode = false;

			if(IsMobile === true){
				if(this.TakeTouchButton.enabled === true){
					this.TakeTouchButton.enabled = false;
				}

				if(this.EnterVehicleTouchButton.enabled === true){
					this.EnterVehicleTouchButton.enabled = false;
				}

				if(this.DeathTouchButton.enabled === true){
					this.DeathTouchButton.enabled = false;
				}
			}

			if(this.player.script.firstPersonMovement.dying === false && this.player.script.firstPersonMovement.TimeAlive >= 1){
				if(this.player.script.firstPersonMovement.crawling === true){
					this.PlayerTextInfo.enabled = true;
					this.PlayerTextInfo.element.text = 'PRESS [color="#F5B800"]F[/color] TO SURRENDER';
					
					if(IsMobile === true){
						if(this.DeathTouchButton.enabled === false){
							this.DeathTouchButton.enabled = true;
						}
					}

				}else if(this.SmartFoxServer.CanRequestBoat === true){
					this.PlayerTextInfo.enabled = true;
					this.PlayerTextInfo.element.text = 'PRESS [color="#F5B800"]E[/color] TO ENTER VEHICLE';

				}else if(this.DialogBox.enabled === false){
					if(this.player.script.weaponManager.CurrentBuyMenu && this.BuyWeapons.enabled === false){
						this.PlayerTextInfo.enabled = true;
						this.PlayerTextInfo.element.text = 'PRESS [color="#F5B800"]E[/color] TO BUY WEAPONS';

						if(IsMobile === true){
							if(this.TakeTouchButton.enabled === false){
								this.TakeTouchButton.enabled = true;
							}
						}

					}else if(this.player.script.weaponManager.CurrentHelpPlayer){
						this.PlayerTextInfo.enabled = true;
						this.PlayerTextInfo.element.text = 'PRESS [color="#F5B800"]E[/color] TO HELP YOUR TEAMMATE';

						this.player.script.weaponManager.OnKeyE();

						if(IsMobile === true){
							if(this.TakeTouchButton.enabled === false){
								this.TakeTouchButton.enabled = true;
							}                    
						}

					}else if(this.player.script.weaponManager.CurrentPickup && this.player.script.weaponManager.CurrentPickup.name !== "Grenade"){
						this.PlayerTextInfo.enabled = true;
						this.PlayerTextInfo.element.text = 'PRESS [color="#F5B800"]E[/color] TO PICK UP ' + this.player.script.weaponManager.CurrentPickup.name.toUpperCase();

						if(IsMobile === true){
							if(this.TakeTouchButton.enabled === false){
								this.TakeTouchButton.enabled = true;
							}
						}

					}else if(this.vehicle && this.vehicle.script){
						this.PlayerTextInfo.enabled = true;
						this.PlayerTextInfo.element.text = 'PRESS [color="#F5B800"]E[/color] TO ENTER VEHICLE';

						if(this.vehicle.script.vehicle.ExitPassengerPos){
							if(this.IsMapEditor() === false) {
								if(this.VehicleIsMyOwner(this.vehicle) === false){
									let currentId = this.vehicle.script.syncVehicle.owner;

									if(currentId !== -999){
										let owner = this.SmartFoxServer.PlayerIdIsConnected(currentId);

										if(owner === true){
											this.passengerMode = true;
											this.PlayerTextInfo.element.text = 'PRESS [color="#F5B800"]E[/color] TO ENTER AS A PASSENGER OR [color="#F5B800"]HOLD[/color] TO CARJACK';
										}
									}
								}
							}
							
						}else{
							if(this.IsMapEditor() === false) {
								if(this.VehicleIsMyOwner(this.vehicle) === false){
									let currentId = this.vehicle.script.syncVehicle.owner;

									if(currentId !== -999){
										let owner = this.SmartFoxServer.PlayerIdIsConnected(currentId);

										if(owner === true){
											this.PlayerTextInfo.element.text = 'HOLD [color="#F5B800"]E[/color] TO CARJACK';
										}
									}
								}
							}
						}

						if(IsMobile === true){
							if(this.EnterVehicleTouchButton.enabled === false){
								this.EnterVehicleTouchButton.enabled = true;
							}
						}

					}else if(this.vehiclepassenger && this.vehiclepassenger.script){
						if(this.VehicleIsMyOwner(this.vehiclepassenger) === false){
							this.PlayerTextInfo.enabled = true;
							this.PlayerTextInfo.element.text = 'PRESS [color="#F5B800"]E[/color] TO ENTER AS A PASSENGER';
						}

					}else if(this.player.script.firstPersonMovement.timeInAir >= 4){
						this.PlayerTextInfo.enabled = true;
						this.PlayerTextInfo.element.text = 'PRESS [color="#F5B800"]E[/color] TO RESPAWN';

						if(IsMobile === true){
							if(this.DeathTouchButton.enabled === false){
								this.DeathTouchButton.enabled = true;
							}
						}

					}else if(this.player.script.firstPersonMovement.KeyTakenText){
						this.PlayerTextInfo.enabled = true;
						this.PlayerTextInfo.element.text = '[color="#F5B800"]KEY[/color] TAKEN';

					}else if(this.player.script.firstPersonMovement.KeyLockedText){
						this.PlayerTextInfo.enabled = true;
						this.PlayerTextInfo.element.text = 'YOU NEED A [color="#F5B800"]KEY[/color] TO OPEN DOOR';

					}else if(this.player.script.firstPersonMovement.KeyChestLockedText){
						this.PlayerTextInfo.enabled = true;
						this.PlayerTextInfo.element.text = 'YOU NEED A [color="#F5B800"]KEY[/color] TO OPEN CHEST';
					}
				}
			}

			if(IsMobile === true){
				if(this.PlayerTextInfo.enabled === true){
					this.PlayerTextInfo.enabled = false;
				}
			}

			if(this.GameController.RoundEndUI.enabled === true || this.player.script.firstPersonMovement.dying === true || this.noallowentervehicle === true){
				this.PlayerTextInfo.enabled = false;
			}
			
			let CurrentWeapon = null;

			if(this.player.script.weaponManager.currentWeapon){
				CurrentWeapon = this.player.script.weaponManager.currentWeapon;
			}

			let highestweapon = "0";

			if(this.player.script.weaponManager.Weapon1){
				this.Weapon1.element.color = new pc.Color(1, 1, 1);

				if(CurrentWeapon){
					if(CurrentWeapon.name === this.player.script.weaponManager.Weapon1.name){
						this.Weapon1.element.color = new pc.Color(0.5647, 0.9020, 0.0);
					}
				}

				if(this.player.script.weaponManager.Weapon1 !== this.Weapon1Temp){
					let texture = this.GetWeaponTexture(this.player.script.weaponManager.Weapon1.name);

					if(texture){
						this.Weapon1.element.texture = texture.resource;
					}

					this.Weapon1Temp = this.player.script.weaponManager.Weapon1;
				}

				if(this.Weapon1.enabled === false){
					this.Weapon1.enabled = true;
				}

				highestweapon = "1";

			}else{
				if(this.Weapon1.enabled === true){
					this.Weapon1.enabled = false;
				}
			}

			if(this.player.script.weaponManager.Weapon2){
				this.Weapon2.element.color = new pc.Color(1, 1, 1);

				if(CurrentWeapon){
					if(CurrentWeapon.name === this.player.script.weaponManager.Weapon2.name){
						this.Weapon2.element.color = new pc.Color(0.5647, 0.9020, 0.0);
					}
				}

				if(this.player.script.weaponManager.Weapon2 !== this.Weapon2Temp){
					let texture = this.GetWeaponTexture(this.player.script.weaponManager.Weapon2.name);

					if(texture){
						this.Weapon2.element.texture = texture.resource;
					}

					this.Weapon2Temp = this.player.script.weaponManager.Weapon2;
				}

				if(this.Weapon2.enabled === false){
					this.Weapon2.enabled = true;
				}

				highestweapon = "2";

			}else{
				if(this.Weapon2.enabled === true){
					this.Weapon2.enabled = false;
				}
			}

			if(this.player.script.weaponManager.Weapon3){
				this.Weapon3.element.color = new pc.Color(1, 1, 1);

				if(CurrentWeapon){
					if(CurrentWeapon.name === this.player.script.weaponManager.Weapon3.name){
						this.Weapon3.element.color = new pc.Color(0.5647, 0.9020, 0.0);
					}
				}

				if(this.player.script.weaponManager.Weapon3 !== this.Weapon3Temp){
					let texture = this.GetWeaponTexture(this.player.script.weaponManager.Weapon3.name);

					if(texture){
						this.Weapon3.element.texture = texture.resource;
					}

					this.Weapon3Temp = this.player.script.weaponManager.Weapon3;
				}

				if(this.Weapon3.enabled === false){
					this.Weapon3.enabled = true;
				}

				highestweapon = "3";

			}else{
				if(this.Weapon3.enabled === true){
					this.Weapon3.enabled = false;
				}
			}

			if(this.player.script.weaponManager.Weapon4){
				this.Weapon4.element.color = new pc.Color(1, 1, 1);

				if(CurrentWeapon){
					if(CurrentWeapon.name === this.player.script.weaponManager.Weapon4.name){
						this.Weapon4.element.color = new pc.Color(0.5647, 0.9020, 0.0);
					}
				}

				if(this.player.script.weaponManager.Weapon4 !== this.Weapon4Temp){
					let texture = this.GetWeaponTexture(this.player.script.weaponManager.Weapon4.name);

					if(texture){
						this.Weapon4.element.texture = texture.resource;
					}

					this.Weapon4Temp = this.player.script.weaponManager.Weapon4;
				}

				if(this.Weapon4.enabled === false){
					this.Weapon4.enabled = true;
				}

				highestweapon = "4";

			}else{
				if(this.Weapon4.enabled === true){
					this.Weapon4.enabled = false;
				}
			}

			let offsetY = 0;

			if(IsTablet === true){
				offsetY = 170;
			}

			if(highestweapon === "0"){
				this.GrenadeIcon.setLocalPosition(this.GrenadeIcon.getLocalPosition().x, 105 + offsetY, this.GrenadeIcon.getLocalPosition().z);
				this.GrenadeCount.setLocalPosition(this.GrenadeCount.getLocalPosition().x, 114 + offsetY, this.GrenadeCount.getLocalPosition().z);

			}else if(highestweapon === "1"){
				this.GrenadeIcon.setLocalPosition(this.GrenadeIcon.getLocalPosition().x, 150 + offsetY, this.GrenadeIcon.getLocalPosition().z);
				this.GrenadeCount.setLocalPosition(this.GrenadeCount.getLocalPosition().x, 1594 + offsetY, this.GrenadeCount.getLocalPosition().z);

			}else if(highestweapon === "2"){
				this.GrenadeIcon.setLocalPosition(this.GrenadeIcon.getLocalPosition().x, 195 + offsetY, this.GrenadeIcon.getLocalPosition().z);
				this.GrenadeCount.setLocalPosition(this.GrenadeCount.getLocalPosition().x, 204 + offsetY, this.GrenadeCount.getLocalPosition().z);

			}else if(highestweapon === "3"){
				this.GrenadeIcon.setLocalPosition(this.GrenadeIcon.getLocalPosition().x, 245 + offsetY, this.GrenadeIcon.getLocalPosition().z);
				this.GrenadeCount.setLocalPosition(this.GrenadeCount.getLocalPosition().x, 254 + offsetY, this.GrenadeCount.getLocalPosition().z);

			}else if(highestweapon === "4"){
				this.GrenadeIcon.setLocalPosition(this.GrenadeIcon.getLocalPosition().x, 295 + offsetY, this.GrenadeIcon.getLocalPosition().z);
				this.GrenadeCount.setLocalPosition(this.GrenadeCount.getLocalPosition().x, 304 + offsetY, this.GrenadeCount.getLocalPosition().z);
			}

			if(CurrentWeapon){
				//texture
				if(CurrentWeapon !== this.CurrentWeaponTemp){
					/*
					let texture = this.GetWeaponTexture(CurrentWeapon.name);

					if(texture){
						this.MainWeapon.element.texture = texture.resource;
					}
					*/

					this.MainWeaponName.element.text = CurrentWeapon.name.toUpperCase();

					this.CurrentWeaponTemp = CurrentWeapon;
				}

				//ammo
				this.MainWeaponRound.element.text = CurrentWeapon.script.gunBehaviour.LoadedBullets + "/";
				this.MainWeaponAmmo.element.text = CurrentWeapon.script.gunBehaviour.BulletInventory;

				if(CurrentWeapon.name === "Knife" || CurrentWeapon.name === "Bat" || CurrentWeapon.name === "Grenade"){
					this.MainWeaponRound.element.text = "";
					this.MainWeaponAmmo.element.text = "";

				}else if(CurrentWeapon.name === "RPG"){
					this.MainWeaponRound.element.text = CurrentWeapon.script.gunBehaviour.LoadedBullets;
					this.MainWeaponAmmo.element.text = "";
				}

				//grenade
				let hasGrenades = this.player.script.weaponManager.grenadeAmmo >= 1;

				// Solo cambia si es necesario
				if (this.GrenadeUI.enabled !== hasGrenades) {
					this.GrenadeUI.enabled = hasGrenades;
				}

				if (this.GrenadeTouchButton.enabled !== hasGrenades) {
					this.GrenadeTouchButton.enabled = hasGrenades;
				}

				// Solo actualiza el texto si cambia
				if (this.GrenadeCount.element.text !== this.player.script.weaponManager.grenadeAmmo.toString()) {
					this.GrenadeCount.element.text = this.player.script.weaponManager.grenadeAmmo;
				}

				//hp
				let h = this.player.script.firstPersonMovement.health;

				if(h < 100){
					this.HPValue.element.text = h;

				}else{
					this.HPValue.element.text = (h - 100);
				}
				if(h <= 0){
					this.HPValue.element.text = '0';
				}

				//this.HPValue.element.text = this.player.script.firstPersonMovement.health;
			}

			//game ui
			if(this.player.enabled === true && this.FreeLookCamera.enabled === false && this.GameController.RoundEndUI.enabled === false && this.GameController.PauseUI.enabled === false && this.PreviewCameraMain.enabled === false && this.GameController.Options.OptionsInGameMobile.enabled === false && this.SmartFoxServer.waitingDeathTimer === false && this.SmartFoxServer.YouDied.enabled === false && this.SmartFoxServer.PopupInGame.enabled === false){
				if(this.GameUI.enabled === false){
					this.GameUI.enabled = true;
				}
				if(this.PlayerUI.enabled === false){
					this.PlayerUI.enabled = true;
				}

			}else{
				if(this.GameUI.enabled === true){
					this.GameUI.enabled = false;
				}
				if(this.PlayerUI.enabled === true){
					this.PlayerUI.enabled = false;
				}
			}

			//on buy menu
			if(this.BuyWeapons.enabled === true){
				if(this.GameController.Chat.enabled === true){
					this.GameController.Chat.enabled = false;
				}
			}else{
				if(this.GameController.Chat.enabled === false){
					this.GameController.Chat.enabled = true;
				}
			}    

			if(this.SmartFoxServer.CurrentTime <= 0){
				this.GameController.Chat.enabled = false;
				this.GameUI.enabled = false;
			}

			if(IsMobile === true){
				if(this.vehicleControlled || this.vehiclepassengerControlled){
					if(this.VehicleTouchControllers.enabled === false){
						this.VehicleTouchControllers.enabled = true;
					}
				}else{
					if(this.VehicleTouchControllers.enabled === true){
						this.VehicleTouchControllers.enabled = false;
					}
				}

				if(this.TouchControllers.enabled === false){
					this.TouchControllers.enabled = true;
				}

				if(this.GameController.PauseUI.enabled === true || this.BuyWeapons.enabled === true || this.SmartFoxServer.waitingDeathTimer === true || this.SmartFoxServer.YouDied.enabled === true || this.SmartFoxServer.PopupInGame.enabled === true){
					if(this.VehicleTouchControllers.enabled === true){
						this.VehicleTouchControllers.enabled = false;
					}

					if(this.TouchControllers.enabled === true){
						this.TouchControllers.enabled = false;
					}
				}
			}
			
			this.GetBestVehicle();
		};
	}
	
};